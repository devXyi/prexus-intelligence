// Command meteorium-replay checks a JSON run export on a disconnected machine.
// It only checks arithmetic consistency. It does not authenticate the document.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"reflect"

	"github.com/devXyi/prexus-intelligence/backend/internal/exposure"
)

const maxFile = 1 << 20

func verify(r io.Reader) error {
	var receipt struct {
		Schema string        `json:"schema_version"`
		Plan   exposure.Plan `json:"plan"`
		Result any           `json:"result"`
	}
	data, err := io.ReadAll(io.LimitReader(r, maxFile+1))
	if err != nil || len(data) > maxFile || json.Unmarshal(data, &receipt) != nil || receipt.Schema != "1.0" {
		return errors.New("expected a single Meteorium 1.0 export up to 1 MiB")
	}
	out, err := exposure.Run(context.Background(), receipt.Plan)
	if err != nil {
		return errors.New("missing or invalid scenario inputs")
	}
	// JSON objects are unordered. Compare the complete result, including
	// explicit zero values, calibration status, percentiles and bin counts.
	var expected any
	b, err := json.Marshal(out)
	if err != nil || json.Unmarshal(b, &expected) != nil || !reflect.DeepEqual(receipt.Result, expected) {
		return errors.New("result differs from local replay with " + exposure.Version)
	}
	return nil
}

func main() {
	if err := verify(os.Stdin); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	fmt.Println("Result reproduced with", exposure.Version, "· source and assumptions unverified")
}
