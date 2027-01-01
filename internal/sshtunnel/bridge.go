package sshtunnel

import (
	"io"
	"net"
)

// bridge gives a forwarded connection the deadlines it lacks: an SSH channel
// refuses SetDeadline, and pgx stops a query with one. The driver gets one end of
// a pipe, which has deadlines, and two goroutines carry the bytes. onClose is
// called once both have stopped.
func bridge(channel net.Conn, address string, onClose func()) net.Conn {
	near, far := net.Pipe()

	sent := make(chan struct{})
	go func() {
		defer close(sent)
		_, _ = io.Copy(channel, far) // until the driver closes its end
		channel.Close()
		far.Close()
	}()
	go func() {
		_, _ = io.Copy(far, channel) // until the server closes, or the tunnel drops
		far.Close()                  // the driver reads what is left, then EOF
		<-sent
		onClose()
	}()

	return &forwarded{Conn: near, address: forwardedAddr(address)}
}

// forwarded is a connection to address through the tunnel. An SSH channel says
// 0.0.0.0:0 is its remote address, and a pipe says "pipe"; pgx dials that address
// again to cancel a query.
type forwarded struct {
	net.Conn
	address forwardedAddr
}

func (f *forwarded) RemoteAddr() net.Addr { return f.address }

type forwardedAddr string

func (forwardedAddr) Network() string  { return "tcp" }
func (a forwardedAddr) String() string { return string(a) }
