package files

import (
	"cmp"
	"strings"
)

type listItem struct {
	name      string
	folded    string
	directory bool
}

func compareListItems(left, right listItem, descending bool) int {
	if left.directory != right.directory {
		if left.directory {
			return -1
		}
		return 1
	}
	if descending {
		left, right = right, left
	}
	if order := compareNatural(left.folded, right.folded); order != 0 {
		return order
	}
	// Names that differ only in case or numeric padding still need a stable page boundary.
	return strings.Compare(left.name, right.name)
}

func digit(value byte) bool { return value >= '0' && value <= '9' }

func numberEnd(value string) int {
	end := 0
	for end < len(value) && digit(value[end]) {
		end++
	}
	return end
}

func compareNatural(left, right string) int {
	for len(left) > 0 && len(right) > 0 {
		if digit(left[0]) && digit(right[0]) {
			leftEnd, rightEnd := numberEnd(left), numberEnd(right)
			leftNumber := strings.TrimLeft(left[:leftEnd], "0")
			rightNumber := strings.TrimLeft(right[:rightEnd], "0")
			if order := cmp.Compare(len(leftNumber), len(rightNumber)); order != 0 {
				return order
			}
			if order := strings.Compare(leftNumber, rightNumber); order != 0 {
				return order
			}
			left, right = left[leftEnd:], right[rightEnd:]
			continue
		}
		if order := cmp.Compare(left[0], right[0]); order != 0 {
			return order
		}
		left, right = left[1:], right[1:]
	}
	return cmp.Compare(len(left), len(right))
}
