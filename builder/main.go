// bim-builder is a standalone CLI and a BIM JSON-RPC driver. Neither interface
// accepts an executable, signing key, branch override or policy path.
package main

import (
	"bytes"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
)

//go:embed engine.mjs
var engine []byte

type object = map[string]any

var verbs = map[string]string{
	"doctor":       "Check local builder enrollment and prerequisites.",
	"capabilities": "Report native platform, supported CI contracts and publication mode.",
	"inspect":      "Resolve an open pull request, native suite policy and exact head without running candidate code.",
	"status":       "Read this host's last attempt and published evidence for the current pull request.",
	"verify":       "Verify published builder-ci records against protected default-branch policy.",
	"run":          "Run native CI for an authorized pull request. Enrolled hosts sign and publish the result.",
}

func describe(provider bool) object {
	list := []object{}
	for _, name := range []string{"doctor", "capabilities", "inspect", "status", "verify", "run"} {
		args := []object{}
		if name != "doctor" && name != "capabilities" {
			args = append(args, object{"name": "repo", "type": "string", "positional": true, "required": true, "help": "OWNER/REPO"}, object{"name": "pr", "type": "int", "required": true, "help": "Pull request number"})
			if name == "run" {
				// Approval must be bound to the reviewed head, even if the PR moves.
				args = append(args, object{"name": "head", "type": "string", "required": provider, "help": "Require this full commit SHA"})
			}
		}
		effect := "read"
		if name == "run" {
			effect = "mutate"
			if provider {
				effect = "write"
			}
		}
		list = append(list, object{"name": name, "description": verbs[name], "effect": effect, "output": "json", "args": args})
	}
	return object{"name": "builder", "protocol_version": "2.0", "kind": "static", "version": "0.2.0", "verbs": list, "extensions": []string{}, "magic": []string{}, "requires": []string{"network:*"}}
}

type request struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id"`
	Method  string          `json:"method"`
	Params  object          `json:"params"`
}

func parse(argv []string, in io.Reader) (request, error) {
	r := request{Params: object{}}
	if len(argv) == 0 {
		d := json.NewDecoder(io.LimitReader(in, 65536))
		d.UseNumber()
		if err := d.Decode(&r); err != nil || r.JSONRPC != "2.0" || len(r.ID) == 0 {
			return r, errors.New("expected a JSON-RPC 2.0 request or a CLI command")
		}
		return r, nil
	}
	r.Method = argv[0]
	for i := 1; i < len(argv); i++ {
		a := argv[i]
		if a == "--json" {
			continue
		}
		k, v := "repo", a
		if strings.HasPrefix(a, "-") {
			if a == "--provider" && r.Method == "describe" {
				r.Params["provider"] = true
				continue
			}
			if (a != "--pr" && a != "--head" && a != "--repo") || i+1 >= len(argv) {
				return r, errors.New("invalid flag or missing value")
			}
			i++
			k, v = a[2:], argv[i]
		}
		if _, ok := r.Params[k]; ok {
			return r, errors.New("duplicate argument")
		}
		r.Params[k] = v
	}
	return r, nil
}

var repoRE = regexp.MustCompile("^[A-Za-z0-9][A-Za-z0-9-]*/[A-Za-z0-9_][A-Za-z0-9._-]*$")
var headRE = regexp.MustCompile("^[0-9a-f]{40}$")

func invoke(r request) (any, error) {
	if r.Method == "describe" && len(r.Params) == 0 {
		return describe(false), nil
	}
	if r.Method == "describe" && r.JSONRPC == "" && len(r.Params) == 1 && r.Params["provider"] == true {
		return describe(true), nil
	}
	if r.Method == "version" && len(r.Params) == 0 {
		return object{"name": "builder", "version": "0.2.0"}, nil
	}
	if _, ok := verbs[r.Method]; !ok {
		return nil, errors.New("unknown method; use describe")
	}
	if r.Method == "capabilities" || r.Method == "doctor" {
		if len(r.Params) > 0 {
			return nil, errors.New("unexpected arguments")
		}
	} else {
		for k := range r.Params {
			if k != "repo" && k != "pr" && !(k == "head" && r.Method == "run") {
				return nil, errors.New("unexpected argument")
			}
		}
		repo, _ := r.Params["repo"].(string)
		n, err := strconv.ParseUint(fmt.Sprint(r.Params["pr"]), 10, 32)
		if err != nil || n == 0 || !repoRE.MatchString(repo) {
			return nil, errors.New("expected OWNER/REPO --pr NUMBER")
		}
		r.Params["pr"] = n
		if h, ok := r.Params["head"]; ok && !headRE.MatchString(fmt.Sprint(h)) {
			return nil, errors.New("head must be a full commit SHA")
		}
	}
	dir := os.Getenv("BUILDER_CONFIG_DIR")
	if dir == "" {
		base, err := os.UserConfigDir()
		if err != nil {
			return nil, errors.New("set BUILDER_CONFIG_DIR")
		}
		dir = filepath.Join(base, "bim-builder")
	}
	if !filepath.IsAbs(dir) {
		return nil, errors.New("BUILDER_CONFIG_DIR must be absolute")
	}
	node, err := exec.LookPath("node")
	if err != nil && runtime.GOOS == "windows" {
		node = filepath.Join(os.Getenv("ProgramFiles"), "nodejs", "node.exe")
	}
	if !filepath.IsAbs(node) {
		return nil, errors.New("Node 20+ required")
	}
	data, _ := json.Marshal(object{"verb": r.Method, "args": r.Params, "dir": dir})
	cmd := exec.Command(node, "--input-type=module", "-", string(data))
	cmd.Stdin = bytes.NewReader(engine)
	cmd.Env = []string{}
	for _, s := range os.Environ() {
		k := strings.ToUpper(strings.SplitN(s, "=", 2)[0])
		if strings.HasPrefix(k, "NODE_") || strings.HasPrefix(k, "CI_") || strings.HasPrefix(k, "GIT_") {
			continue
		}
		cmd.Env = append(cmd.Env, s)
	}
	b, err := cmd.Output()
	var result struct {
		Value json.RawMessage
		Error string
	}
	if err != nil || json.Unmarshal(b, &result) != nil {
		return nil, errors.New("builder engine failed")
	}
	if result.Error != "" {
		return nil, errors.New(result.Error)
	}
	if result.Value == nil {
		return nil, errors.New("builder returned no result")
	}
	return result.Value, nil
}

func main() {
	r, err := parse(os.Args[1:], os.Stdin)
	var out any
	if err == nil {
		out, err = invoke(r)
	}
	if r.JSONRPC == "2.0" {
		reply := object{"jsonrpc": "2.0", "id": r.ID}
		if err != nil {
			reply["error"] = object{"code": -32000, "message": err.Error(), "data": object{"kind": "builder-error", "hint": "Check builder doctor and inspect."}}
		} else {
			reply["result"] = out
		}
		out = reply
	} else if err != nil {
		out = object{"ok": false, "error": object{"kind": "builder-error", "message": err.Error()}}
	}
	json.NewEncoder(os.Stdout).Encode(out)
	if err != nil {
		os.Exit(1)
	}
}
