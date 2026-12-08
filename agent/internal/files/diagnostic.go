package files

import (
	"errors"

	"golang.org/x/sys/unix"
)

type Diagnostic struct {
	Stage string
	Cause string
}

type syscallStage struct {
	stage string
	err   error
}

func (failure syscallStage) Error() string { return failure.stage }
func (failure syscallStage) Unwrap() error { return failure.err }

func (diagnostic *Diagnostic) note(stage string, err error) {
	if diagnostic == nil {
		return
	}
	diagnostic.Stage = stage
	diagnostic.Cause = "operation_failed"
	var syscallFailure syscallStage
	if errors.As(err, &syscallFailure) {
		diagnostic.Stage = syscallFailure.stage
	}
	var errno unix.Errno
	if errors.As(err, &errno) {
		diagnostic.Cause = errno.Error()
	} else if errors.Is(err, errMountTableLimit) {
		diagnostic.Cause = "mount_table_limit"
	}
}
