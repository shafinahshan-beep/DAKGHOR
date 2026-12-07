
import net from "node:net";//provides tcp server and client functionality
import handleSmtpConnection from "./src/smtp/smtp-session.js"
// Our SMTP server will listen on this port
const PORT = 2525;

// Create a TCP server //eta alada socket connection handle korbe
const server = net.createServer((socket) => {

    console.log("A client connected!");
    console.log("Client connected!");
    //some useful information about the connection
    // console.log("Remote IP:", socket.remoteAddress);

    // console.log("Remote Port:", socket.remotePort);

    // console.log("Local IP:", socket.localAddress);

    // console.log("Local Port:", socket.localPort);

    handleSmtpConnection(socket)

    // Send welcome message ///220 is the SMTP code for "Service ready"
    // \r\n is used to indicate the end of a line in SMTP communication


    // Receive information from client

});

// Start listening for connections
server.listen(PORT, "127.0.0.1", () => {

    console.log(`DakGhor running on port ${PORT}`);

});
