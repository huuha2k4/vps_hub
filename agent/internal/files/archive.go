package files

import (
	"archive/tar"
	"archive/zip"
	"compress/flate"
	"compress/gzip"
	"context"
	"encoding/binary"
	"errors"
	"io"
	"os"
	"path"
	"strconv"
	"strings"

	"golang.org/x/sys/unix"
)

const archiveRatio int64 = 256

func archiveLimit() int64 {
	mib, err := strconv.ParseInt(os.Getenv("VPSHUB_ARCHIVE_MAX_MIB"), 10, 64)
	if err != nil || mib < 64 || mib > 4096 {
		mib = 1024
	}
	return mib * 1024 * 1024
}

var errArchive = errors.New("invalid archive")

func IsArchive(action string) bool {
	return action == "FILE_ARCHIVE_CREATE" || action == "FILE_ARCHIVE_EXTRACT"
}

func archiveFormat(name string) string {
	name = strings.ToLower(name)
	for _, format := range []string{"tar.gz", "tgz", "zip", "tar"} {
		if strings.HasSuffix(name, "."+format) {
			return format
		}
	}
	return ""
}

func diskSpace(fd int, size int64) error {
	var stat unix.Statfs_t
	if err := unix.Fstatfs(fd, &stat); err != nil {
		return err
	}
	// Round the requested bytes up to filesystem blocks.
	if stat.Bsize <= 0 || uint64((size+stat.Bsize-1)/stat.Bsize) > stat.Bavail {
		return unix.ENOSPC
	}
	return nil
}

// The bounded buffer also detects private key markers that straddle a read.
func streamArchiveFile(ctx context.Context, out io.Writer, in io.Reader, size int64, buf []byte) error {
	var seen int64
	tail := 0
	for {
		if err := ctx.Err(); err != nil {
			return err
		}
		n, err := in.Read(buf[tail:])
		seen += int64(n)
		if seen > size {
			return errArchive
		}
		if privateKeyContent(buf[:tail+n]) {
			return unix.EPERM
		}
		if _, writeErr := out.Write(buf[tail : tail+n]); writeErr != nil {
			return writeErr
		}
		if err == io.EOF {
			if seen != size {
				return errArchive
			}
			return nil
		}
		if err != nil {
			return err
		}
		end := tail + n
		tail = min(end, 256)
		copy(buf, buf[end-tail:end])
	}
}

type archiveEntryWriter func(string, bool, int64) (io.Writer, error)

func writeArchive(file io.Writer, format string, emit func(archiveEntryWriter) error) error {
	switch format {
	case "zip":
		archive := zip.NewWriter(file)
		archive.RegisterCompressor(zip.Deflate, func(out io.Writer) (io.WriteCloser, error) {
			return flate.NewWriter(out, flate.HuffmanOnly)
		})
		err := emit(func(name string, dir bool, _ int64) (io.Writer, error) {
			header := &zip.FileHeader{Name: name, Method: zip.Deflate}
			header.SetMode(0600)
			if dir {
				header.Name += "/"
				header.Method = zip.Store
				header.SetMode(os.ModeDir | 0700)
			}
			return archive.CreateHeader(header)
		})
		return errors.Join(err, archive.Close())
	case "tar", "tar.gz", "tgz":
		var compression *gzip.Writer
		if format != "tar" {
			var err error
			compression, err = gzip.NewWriterLevel(file, flate.HuffmanOnly)
			if err != nil {
				return err
			}
			file = compression
		}
		archive := tar.NewWriter(file)
		err := emit(func(name string, dir bool, size int64) (io.Writer, error) {
			header := &tar.Header{Name: name, Size: size, Mode: 0600, Typeflag: tar.TypeReg}
			if dir {
				header.Name += "/"
				header.Mode, header.Size, header.Typeflag = 0700, 0, tar.TypeDir
			}
			return archive, archive.WriteHeader(header)
		})
		err = errors.Join(err, archive.Close())
		if compression != nil {
			err = errors.Join(err, compression.Close())
		}
		return err
	}
	return errArchive
}

func archiveNode(ctx context.Context, parent int, node *mutationNode, name string, emit archiveEntryWriter, buf []byte) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	fd, err := openNode(parent, node)
	if err != nil {
		return err
	}
	defer unix.Close(fd)
	out, err := emit(name, node.directory(), node.stat.Size)
	if err != nil {
		return err
	}
	if node.directory() {
		for _, child := range node.children {
			if err := archiveNode(ctx, fd, child, path.Join(name, child.name), emit, buf); err != nil {
				return err
			}
		}
	} else {
		in, err := os.Open(procFD(fd))
		if err != nil {
			return err
		}
		defer in.Close()
		if err := streamArchiveFile(ctx, out, in, node.stat.Size, buf); err != nil {
			return err
		}
	}
	var current unix.Stat_t
	if unix.Fstat(fd, &current) != nil || current.Ctim != node.stat.Ctim {
		return errChanged
	}
	return currentAt(parent, node.name, &current)
}

func (scope *fileScope) compress(ctx context.Context, input request, out *os.File, buf []byte) error {
	return scope.compressBounded(ctx, input, out, buf, archiveLimit())
}

func (scope *fileScope) compressBounded(ctx context.Context, input request, out *os.File, buf []byte, limit int64) error {
	budget := &mutationBudget{byteLimit: limit}
	return writeArchive(out, input.Format, func(emit archiveEntryWriter) error {
		for _, relative := range input.Paths {
			parent, base, _, err := scope.mutationParent(relative)
			if err != nil {
				return err
			}
			node, err := scope.scan(ctx, parent, base, relative, budget, true)
			if err == nil {
				err = diskSpace(int(out.Fd()), budget.bytes+2*1024*1024)
			}
			if err == nil {
				err = archiveNode(ctx, parent, node, path.Base(relative), emit, buf)
			}
			unix.Close(parent)
			if err != nil {
				return err
			}
		}
		return nil
	})
}

type extractArchiveEntry func(name string, dir bool, size int64, reader io.Reader) error

func zipDirectoryBudget(file *os.File, size int64) error {
	const record = 22
	if size < record {
		return errArchive
	}
	tail := make([]byte, min(size, record+65535))
	if _, err := file.ReadAt(tail, size-int64(len(tail))); err != nil {
		return err
	}
	for index := len(tail) - record; index >= 0; index-- {
		end := tail[index:]
		if string(end[:4]) != "PK\x05\x06" || int(binary.LittleEndian.Uint16(end[20:22])) != len(end)-record {
			continue
		}
		count := binary.LittleEndian.Uint16(end[10:12])
		length := binary.LittleEndian.Uint32(end[12:16])
		offset := binary.LittleEndian.Uint32(end[16:20])
		if count > maxMutationEntries || length > 2*1024*1024 {
			return errBudget
		}
		if binary.LittleEndian.Uint32(end[4:8]) != 0 || binary.LittleEndian.Uint16(end[8:10]) != count ||
			int64(offset)+int64(length) != size-int64(len(tail)-index) {
			return errArchive
		}
		return nil
	}
	return errArchive
}

func unpackZip(file *os.File, size int64, emit extractArchiveEntry) error {
	if err := zipDirectoryBudget(file, size); err != nil {
		return err
	}
	archive, err := zip.NewReader(file, size)
	if err != nil {
		return errArchive
	}
	if len(archive.File) > maxMutationEntries {
		return errBudget
	}
	for _, entry := range archive.File {
		dir := entry.Mode().IsDir()
		if !dir && !entry.Mode().IsRegular() || entry.UncompressedSize64 > uint64(archiveLimit()) ||
			dir && entry.UncompressedSize64 != 0 {
			return errArchive
		}
		if entry.UncompressedSize64 > 1024*1024 && entry.UncompressedSize64/uint64(archiveRatio) > entry.CompressedSize64 {
			return errBudget
		}
		reader, err := entry.Open()
		if err != nil {
			return errArchive
		}
		err = emit(entry.Name, dir, int64(entry.UncompressedSize64), reader)
		reader.Close()
		if err != nil {
			return err
		}
	}
	return nil
}

func unpackTar(in io.Reader, emit extractArchiveEntry) error {
	archive := tar.NewReader(in)
	for {
		header, err := archive.Next()
		if err == io.EOF {
			return nil
		}
		if err != nil || header.Size < 0 || header.Typeflag != tar.TypeReg && header.Typeflag != tar.TypeDir ||
			header.Typeflag == tar.TypeDir && header.Size != 0 {
			return errArchive
		}
		for key := range header.PAXRecords {
			if strings.HasPrefix(key, "GNU.sparse.") {
				return errArchive
			}
		}
		if err := emit(header.Name, header.Typeflag == tar.TypeDir, header.Size, archive); err != nil {
			return err
		}
	}
}

func (scope *fileScope) extract(ctx context.Context, input request, stage *staging, buf []byte) error {
	archiveBytes := archiveLimit()
	archiveEnvelope := archiveBytes + 8*1024*1024
	parent, base, leaf, err := scope.mutationParent(input.Path)
	if err != nil {
		return err
	}
	defer unix.Close(parent)
	node := &mutationNode{name: leaf}
	fd, err := scope.open(parent, base, leaf, unix.O_PATH|unix.O_NOFOLLOW, 0)
	if err != nil {
		return err
	}
	defer unix.Close(fd)
	if err := unix.Fstat(fd, &node.stat); err != nil {
		return err
	}
	if node.stat.Mode&unix.S_IFMT != unix.S_IFREG || node.stat.Nlink != 1 {
		return errUnsafeType
	}
	if node.stat.Size > archiveEnvelope {
		return errBudget
	}
	in, err := os.Open(procFD(fd))
	if err != nil {
		return err
	}
	defer in.Close()
	if err := unix.Mkdirat(stage.fd, "payload", 0700); err != nil {
		return err
	}
	root := procFD(stage.fd) + "/payload"
	seen := make(map[string]bool)
	directories := make(map[string]bool)
	var bytes int64
	emit := func(name string, dir bool, size int64, source io.Reader) error {
		if err := ctx.Err(); err != nil {
			return err
		}
		if dir {
			name = strings.TrimSuffix(name, "/")
		}
		if name == "" || safePath(name, scope.administrator) != "" ||
			scope.mutationPath(input.Destination+"/"+name) != "" || seen[name] {
			return errArchive
		}
		seen[name] = true
		if len(seen) > maxMutationEntries || size > archiveBytes-bytes ||
			input.Format != "tar" && bytes+size > max(1024*1024, archiveRatio*node.stat.Size) {
			return errBudget
		}
		bytes += size
		directory := path.Dir(name)
		if dir {
			directory = name
		}
		for item := directory; item != "." && !directories[item]; item = path.Dir(item) {
			directories[item] = true
			if len(directories)+len(seen) > 2*maxMutationEntries {
				return errBudget
			}
		}
		if err := os.MkdirAll(path.Join(root, directory), 0700); err != nil {
			return err
		}
		if dir {
			return nil
		}
		if err := diskSpace(stage.fd, size); err != nil {
			return err
		}
		out, err := os.OpenFile(path.Join(root, name), os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
		if err != nil {
			return err
		}
		err = streamArchiveFile(ctx, out, source, size, buf)
		return errors.Join(err, out.Close())
	}
	switch input.Format {
	case "zip":
		err = unpackZip(in, node.stat.Size, emit)
	case "tar":
		err = unpackTar(in, emit)
	case "tar.gz", "tgz":
		reader, openErr := gzip.NewReader(in)
		if openErr != nil {
			return errArchive
		}
		defer reader.Close()
		// Bound headers and trailing data as well as extracted file bytes.
		bounded := &io.LimitedReader{R: reader, N: min(archiveEnvelope, max(2*1024*1024, archiveRatio*node.stat.Size))}
		err = unpackTar(bounded, emit)
		if err == nil {
			_, err = io.Copy(io.Discard, bounded)
			if bounded.N == 0 {
				err = errBudget
			}
		}
	default:
		return errArchive
	}
	if err != nil {
		return err
	}
	var current unix.Stat_t
	if unix.Fstat(fd, &current) != nil || current.Ctim != node.stat.Ctim {
		return errChanged
	}
	return currentAt(parent, leaf, &current)
}

func (scope *fileScope) archive(ctx context.Context, action string, input request) (any, string) {
	if scope.mutationPath(input.Destination) != "" {
		return nil, forbidden
	}
	if action == "FILE_ARCHIVE_CREATE" {
		if input.Format == "" || archiveFormat(input.Destination) != input.Format || len(input.Paths) == 0 || len(input.Paths) > maxBatch {
			return nil, invalid
		}
		names := make(map[string]bool)
		for _, source := range input.Paths {
			if scope.mutationPath(source) != "" {
				return nil, forbidden
			}
			name := path.Base(source)
			if names[name] || atOrBelow(input.Destination, source) {
				return nil, invalid
			}
			names[name] = true
		}
	} else {
		if scope.mutationPath(input.Path) != "" {
			return nil, forbidden
		}
		input.Format = archiveFormat(input.Path)
		if input.Format == "" {
			return nil, invalid
		}
	}
	fail := func(err error) (any, string) {
		switch {
		case errors.Is(err, errArchive), errors.Is(err, zip.ErrChecksum), errors.Is(err, gzip.ErrChecksum), errors.Is(err, io.ErrUnexpectedEOF):
			return nil, "FILE_INVALID_ARCHIVE"
		case errors.Is(err, unix.ENOSPC):
			return nil, "FILE_NO_SPACE"
		}
		return nil, scope.mutationFailure("archive", err)
	}
	parent, base, name, err := scope.mutationParent(input.Destination)
	if err != nil {
		return fail(err)
	}
	defer unix.Close(parent)
	var existing unix.Stat_t
	if err := unix.Fstatat(parent, name, &existing, unix.AT_SYMLINK_NOFOLLOW); err == nil {
		return nil, "FILE_ALREADY_EXISTS"
	} else if !errors.Is(err, unix.ENOENT) {
		return fail(err)
	}
	stage, err := newStaging(parent)
	if err != nil {
		return fail(err)
	}
	defer stage.close()
	defer os.RemoveAll(procFD(stage.fd) + "/payload")
	buffer := make([]byte, 64*1024+256)
	if action == "FILE_ARCHIVE_CREATE" {
		out, openErr := os.OpenFile(procFD(stage.fd)+"/payload", os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
		if openErr != nil {
			return fail(openErr)
		}
		err = scope.compress(ctx, input, out, buffer)
		if err == nil {
			err = out.Sync()
		}
		err = errors.Join(err, out.Close())
	} else {
		err = scope.extract(ctx, input, stage, buffer)
	}
	if err != nil {
		return fail(err)
	}
	if err := ctx.Err(); err != nil {
		return fail(err)
	}
	if err := scope.verifyMutationDir(parent, base); err != nil {
		return fail(err)
	}
	if err := unix.Renameat2(stage.fd, "payload", parent, name, unix.RENAME_NOREPLACE); err != nil {
		return fail(err)
	}
	return map[string]any{"count": 1}, ""
}
