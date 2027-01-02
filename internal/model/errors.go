package model

import (
	"errors"
	"fmt"
)

// Errors of the domain. They live here, a package with no dependencies on the
// rest of the application, so that internal/apperr can recognise them without
// importing the services that return them.
var (
	// ErrPasswordRequired is returned when the password of a connection is not
	// known: it was not saved, and the session it was typed in has ended.
	ErrPasswordRequired = errors.New("password required: enter it to connect")
	// ErrConnectionNotFound is returned for an unknown connection UUID.
	ErrConnectionNotFound = errors.New("connection not found")
	// ErrUnavailable is returned by every storage backed method when the
	// application could not open its local storage at startup.
	ErrUnavailable = errors.New("pureSQL could not open its local storage")
)

// PasswordNeededError is for settings that the known password of a connection is
// not used with, because they would send it elsewhere. Its text says why, and is
// meant to be shown as is.
type PasswordNeededError struct {
	Msg string
}

func (e *PasswordNeededError) Error() string { return e.Msg }

// ValidationError reports a setting the user must change. Its text is meant
// to be shown as is.
type ValidationError struct {
	Msg string
}

func (e *ValidationError) Error() string { return e.Msg }

func invalidf(format string, args ...any) error {
	return &ValidationError{Msg: fmt.Sprintf(format, args...)}
}
