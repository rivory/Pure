package conn

import (
	"pureSQL/internal/model"
	"pureSQL/internal/store"
)

// passwordFor is the known password of a saved connection, for the settings a
// form has now, as password gives it. It was given for one user of one server,
// so it is not sent anywhere else, nor less protected: when the address, the
// user, the SSH tunnel or the encryption changed like that, the error is a
// model.PasswordNeededError, which says why. An empty password is no secret.
func (c *Service) passwordFor(existing store.Connection, now model.Connection) (string, error) {
	password, err := c.password(existing.ID, existing.SavePassword)
	if err != nil || password == "" {
		return password, err
	}
	if reason := newPasswordReason(existing, now); reason != "" {
		return "", &model.PasswordNeededError{Msg: reason}
	}

	return password, nil
}

// newPasswordReason is why the password has to be typed again, or "".
func newPasswordReason(was store.Connection, now model.Connection) string {
	switch {
	case was.Host != now.Host || was.Port != now.Port:
		return "The address changed. Enter the password for the new address: the saved one is not sent to another server."
	case was.Username != now.Username:
		return "The user name changed. Enter the password of this user."
	case model.SSH(was.SSH).Normalized() != now.SSH.Normalized():
		return "The SSH tunnel changed. Enter the database password again: the saved one is not sent another way."
	case protection(now.SSLMode, now.Host) < protection(was.SSLMode, was.Host):
		return "The new SSL mode protects the password less. Enter it again to use this mode."
	}

	return ""
}

// protection orders the SSL modes by how well a password is protected on its way.
// One that is not known protects nothing; Validate refuses it.
func protection(mode, host string) int {
	resolved, err := model.ResolveSSLMode(mode, host)
	if err != nil {
		return -1
	}
	return map[string]int{
		model.SSLDisable: 0, model.SSLPrefer: 1, model.SSLRequire: 2, model.SSLVerifyCA: 3, model.SSLVerifyFull: 4,
	}[resolved]
}
