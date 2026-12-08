package model

import (
	"errors"
	"fmt"
)

// Errors of the domain. They live here, a package with no dependencies on the
// rest of the application, so that internal/apperr can recognise them without
// importing the services that return them.
var (
	// ErrPasswordRequired is returned when a connection has no stored password,
	// for example after a restart on a system without a keyring.
	ErrPasswordRequired = errors.New("password required: edit the connection and enter it again")
	// ErrConnectionNotFound is returned for an unknown connection UUID.
	ErrConnectionNotFound = errors.New("connection not found")
	// ErrUnavailable is returned by every storage backed method when the
	// application could not open its local storage at startup.
	ErrUnavailable = errors.New("pureSQL could not open its local storage")
)

// ValidationError reports a setting the user must change. Its text is meant
// to be shown as is.
type ValidationError struct {
	Msg string
}

func (e *ValidationError) Error() string { return e.Msg }

func invalidf(format string, args ...any) error {
	return &ValidationError{Msg: fmt.Sprintf(format, args...)}
}
