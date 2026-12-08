package model

import (
	"net"
	"net/url"
	"strconv"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

type ConnectionType string

const (
	Postgres ConnectionType = "postgres"
	Mysql    ConnectionType = "mysql"
)

type Connection struct {
	ID       int            `json:"id"`
	Uuid     uuid.UUID      `json:"uuid"`
	Name     string         `json:"name"`
	Type     ConnectionType `json:"type"`
	Host     string         `json:"host"`
	Port     int            `json:"port"`
	Username string         `json:"username"`
	// Password is never sent to or received from the frontend. It is filled
	// from the secrets store just before a DSN is built.
	Password string `json:"-"`
}

// GetDSN returns the connection URL, without a database name. Credentials are
// escaped, so they may contain characters such as "@", ":" or "/".
func (c Connection) GetDSN() string {
	u := url.URL{
		Scheme: "postgres",
		User:   url.UserPassword(c.Username, c.Password),
		Host:   net.JoinHostPort(c.Host, strconv.Itoa(c.Port)),
	}
	return u.String()
}

type ActiveConnection struct {
	Connection Connection
	Pool       *pgxpool.Pool
}

type Table string

type Database struct {
	Name   string
	Tables []string
}
