//go:build !windows

package dump

import (
	"os/exec"
	"syscall"
)

func hideWindow(*exec.Cmd) {}

// stopGently makes a cancel ask the program to end, and not kill it: pg_dump then
// stops its query on the server. It has a group of its own, so that a script
// around it ends with what it runs. WaitDelay kills it if it does not listen.
func stopGently(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.Cancel = func() error { return syscall.Kill(-cmd.Process.Pid, syscall.SIGTERM) }
}
