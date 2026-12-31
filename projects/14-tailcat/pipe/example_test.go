package pipe_test

import (
	"bytes"
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/SteinsGatee/akuya-rebuilds/projects/14-tailcat/pipe"
)

// The example keeps both endpoints on one computer and passes the invitation
// in memory. A real program shares the secret address with its recipient.
func ExampleListen() {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	listener, err := pipe.Listen(ctx, pipe.Chat, pipe.Options{})
	if err != nil {
		panic(err)
	}
	defer listener.Close()
	answer := make(chan string, 1)
	go func() {
		peer, err := listener.Accept(ctx)
		if err != nil {
			panic(err)
		}
		defer peer.Close()
		var inbound bytes.Buffer
		if _, _, err := pipe.Duplex(peer, strings.NewReader("ack"), &inbound); err != nil {
			panic(err)
		}
		answer <- inbound.String()
	}()
	client, err := pipe.Dial(ctx, listener.Address(), pipe.Chat, pipe.Options{})
	if err != nil {
		panic(err)
	}
	defer client.Close()
	var reply bytes.Buffer
	if _, _, err := pipe.Duplex(client, strings.NewReader("hello"), &reply); err != nil {
		panic(err)
	}
	fmt.Println(client.Path(), <-answer, reply.String())
	// Output: udp hello ack
}
