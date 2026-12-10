package files

import "testing"

func TestTransferDuplicateDotenvStaysProtected(t *testing.T) {
	for _, name := range []string{".env", ".env.local", ".env.production"} {
		duplicate := duplicateTransferName(name, 2)
		if duplicate == name || !dotenvName(duplicate) || safePath("project/"+duplicate, false) != forbidden || safePath("project/"+duplicate, true) != "" {
			t.Fatalf("unexpected policy for duplicate of %q: %q", name, duplicate)
		}
	}
	if name := duplicateTransferName("report.txt", 2); name != "report (2).txt" {
		t.Fatalf("unexpected duplicate name: %q", name)
	}
}
