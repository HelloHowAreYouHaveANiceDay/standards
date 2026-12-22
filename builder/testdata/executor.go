// Fixture observer. Never executes a command supplied by a checkout.
package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
)

func main() {
	var m struct{ Kind, Program, Work string }
	if json.NewDecoder(os.Stdin).Decode(&m) != nil || os.Getenv("GH_TOKEN") != "" || os.Getenv("CI_SIGNING_KEY") != "" {
		os.Exit(2)
	}
	if m.Kind == "probe" && m.Program == "node" {
		fmt.Println("v22.0.0")
		return
	}
	if m.Kind != "command" || m.Program != "node suite.js" {
		os.Exit(2)
	}
	b, e := os.ReadFile(filepath.Join(m.Work, "suite.js"))
	if e != nil {
		os.Exit(2)
	}
	if string(b) != "process.exit(0)" {
		os.Exit(1)
	}
}
