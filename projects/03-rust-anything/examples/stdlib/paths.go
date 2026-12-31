// JSON transport for the installed Go standard library. None of these calls reads a filesystem.
package main

import (
	"bufio"
	"encoding/json"
	"os"
	"path"
)

type Request struct {
	I        int      `json:"i"`
	Function string   `json:"function"`
	Args     []string `json:"args"`
}

func main() {
	input := bufio.NewScanner(os.Stdin)
	output := json.NewEncoder(os.Stdout)
	for input.Scan() {
		var row Request
		if err := json.Unmarshal(input.Bytes(), &row); err != nil {
			panic(err)
		}
		a := row.Args
		var value any
		switch row.Function {
		case "Clean":
			value = path.Clean(a[0])
		case "Base":
			value = path.Base(a[0])
		case "Dir":
			value = path.Dir(a[0])
		case "Ext":
			value = path.Ext(a[0])
		case "Split":
			parent, file := path.Split(a[0])
			value = []string{parent, file}
		case "IsAbs":
			value = path.IsAbs(a[0])
		case "Join":
			value = path.Join(a...)
		case "Match":
			matched, err := path.Match(a[0], a[1])
			var message string
			if err != nil {
				message = err.Error()
			}
			value = map[string]any{"matched": matched, "error": message}
		default:
			panic("Unknown operation " + row.Function)
		}
		if err := output.Encode(map[string]any{"i": row.I, "value": value}); err != nil {
			panic(err)
		}
	}
	if err := input.Err(); err != nil {
		panic(err)
	}
}
