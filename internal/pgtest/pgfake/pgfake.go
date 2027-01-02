// Package pgfake is a PostgreSQL server that says what a test tells it to, for
// what a real one cannot be made to do at a given moment. No PostgreSQL install
// is needed, so the tests that use it always run.
package pgfake

import (
	"net"
	"testing"
	"time"

	"pureSQL/internal/model"

	"github.com/jackc/pgx/v5/pgproto3"
)

// Options say how the server behaves. The functions are called on goroutines of
// the server.
type Options struct {
	// Login is called before a login is accepted, which waits for it.
	Login func()
	// Answer is the outcome of a statement without parameters: the SQLSTATE of
	// its error, "" for none, and the transaction status after it. Without
	// Answer every statement works outside a transaction.
	Answer func(sql string) (sqlState string, status byte)
}

// Start starts a server that stops when the test ends, and returns the settings
// to connect to it with. It accepts any login, without TLS.
func Start(t testing.TB, o Options) model.Connection {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { ln.Close() })

	go func() {
		for {
			c, err := ln.Accept()
			if err != nil {
				return
			}
			go serve(c, o)
		}
	}()

	addr := ln.Addr().(*net.TCPAddr)
	return model.Connection{
		Name: "fake", Type: model.Postgres, Host: addr.IP.String(), Port: addr.Port,
		Username: "u", Password: "p", Database: "db", SSLMode: model.SSLDisable,
	}
}

func serve(c net.Conn, o Options) {
	defer c.Close()
	_ = c.SetDeadline(time.Now().Add(30 * time.Second))

	b := pgproto3.NewBackend(c, c)
	msg, err := b.ReceiveStartupMessage()
	if err != nil {
		return
	}
	if _, ok := msg.(*pgproto3.StartupMessage); !ok { // a cancel request
		return
	}
	if o.Login != nil {
		o.Login()
	}
	b.Send(&pgproto3.AuthenticationOk{})
	b.Send(&pgproto3.ReadyForQuery{TxStatus: 'I'})
	if b.Flush() != nil {
		return
	}

	for {
		msg, err := b.Receive()
		if err != nil {
			return
		}
		q, ok := msg.(*pgproto3.Query)
		if !ok {
			return
		}
		sqlState, status := "", byte('I')
		if o.Answer != nil {
			sqlState, status = o.Answer(q.String)
		}
		if sqlState != "" {
			b.Send(&pgproto3.ErrorResponse{Severity: "ERROR", Code: sqlState, Message: "the test said so"})
		} else {
			b.Send(&pgproto3.CommandComplete{CommandTag: []byte("OK")})
		}
		b.Send(&pgproto3.ReadyForQuery{TxStatus: status})
		if b.Flush() != nil {
			return
		}
	}
}
