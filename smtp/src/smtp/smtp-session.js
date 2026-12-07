import saveMessage from "../storage/local-storage.js";
export default function handleSmtpConnection(socket) {

    // ---------------------------------
    // 1. SESSION STATE
    // ---------------------------------

    let state = "CONNECTED";

    // ---------------------------------
    // 2. EMAIL TRANSACTION DATA
    // ---------------------------------

    let mailFrom = null;
    let recipients = [];
    let messageLines = [];

    // ---------------------------------
    // 3. INPUT BUFFER
    // ---------------------------------

    let buffer = "";

    const MAX_LINE_LENGTH = 1000;
    const MAX_MESSAGE_SIZE = 1024 * 1024;
    const MAX_RECIPIENTS = 100;
    const IDLE_TIMEOUT_MS = 60_000;
    let closing = false;
    let messageSize = 0;
    let messageTooLarge = false;
    // Convert incoming bytes to text.
    // StringDecoder internally handles split UTF-8 characters.
    socket.setEncoding("utf8");

    // ---------------------------------
    // 4. RESPONSE HELPER
    // ---------------------------------

    function reply(code, message) {

        socket.write(`${code} ${message}\r\n`);

    }

    // ---------------------------------
    // 5. RESET EMAIL TRANSACTION
    // ---------------------------------

    function resetTransaction() {

        mailFrom = null;
        recipients = [];
        messageLines = [];
        messageSize = 0;
        messageTooLarge = false


    }

    // ---------------------------------
    // 6. SMTP COMMAND HANDLER
    // ---------------------------------

    function handleCommand(line) {

        const command = line.trim();

        if (!command) {
            reply(500, "Empty command");
            return;
        }

        // Split command and its arguments.
        const spaceIndex = command.indexOf(" ");

        const commandName = (
            spaceIndex === -1
                ? command
                : command.slice(0, spaceIndex)
        ).toUpperCase();

        const argument = (
            spaceIndex === -1
                ? ""
                : command.slice(spaceIndex + 1).trim()
        );

        console.log(`[SMTP] ${commandName}`);

        // ---------------------------------
        // EHLO
        // ---------------------------------

        if (commandName === "EHLO") {

            if (!argument) {
                reply(501, "EHLO requires a hostname");
                return;
            }

            resetTransaction();
            state = "READY";

            socket.write(
                "250-dakghor.local\r\n" +
                "250 HELP\r\n"
            );

            return;
        }

        // ---------------------------------
        // HELO
        // ---------------------------------

        if (commandName === "HELO") {

            if (!argument) {
                reply(501, "HELO requires a hostname");
                return;
            }

            resetTransaction();
            state = "READY";

            reply(250, "Hello " + argument);

            return;
        }

        if (commandName == "HELP") {
            reply("214", "Supported commands: EHLO HELO MAIL RCPT DATA RSET NOOP HELP QUIT")
            return
        }

        // ---------------------------------
        // NOOP
        // ---------------------------------

        if (commandName === "NOOP") {

            reply(250, "OK");
            return;

        }

        // ---------------------------------
        // RSET
        // ---------------------------------

        if (commandName === "RSET") {

            resetTransaction();

            if (state !== "CONNECTED") {
                state = "READY";
            }

            reply(250, "Transaction reset");
            return;

        }

        // ---------------------------------
        // QUIT
        // ---------------------------------

        if (commandName === "QUIT") {

            reply(221, "DakGhor closing connection");
            closing = true
            socket.end();

            return;

        }

        // ---------------------------------
        // MAIL FROM
        // ---------------------------------

        if (commandName === "MAIL") {

            if (state !== "READY" &&
                state !== "MAIL" &&
                state !== "RECIPIENTS") {

                reply(503, "Send EHLO or HELO first");
                return;

            }

            const match = command.match(
                /^MAIL FROM:\s*<([^>]*)>\s*$/i
            );

            if (!match) {
                reply(501, "Invalid MAIL FROM syntax");
                return;
            }

            resetTransaction();

            mailFrom = match[1];

            state = "MAIL";

            reply(250, "Sender accepted");

            return;

        }

        // ---------------------------------
        // RCPT TO
        // ---------------------------------

        if (commandName === "RCPT") {

            if (state !== "MAIL" &&
                state !== "RECIPIENTS") {

                reply(503, "MAIL FROM required first");
                return;

            }


            const match = command.match(
                /^RCPT TO:\s*<([^<>]+)>\s*$/i
            );

            if (!match) {
                reply(501, "Invalid RCPT TO syntax");
                return;
            }

            if (recipients.length >= MAX_RECIPIENTS) {
                reply(452, "Too many recipients");
                return;
            }
            recipients.push(match[1]);

            state = "RECIPIENTS";

            reply(250, "Recipient accepted");

            return;

        }

        // ---------------------------------
        // DATA
        // ---------------------------------

        if (commandName === "DATA") {

            if (state !== "RECIPIENTS" ||
                recipients.length === 0) {

                reply(503, "Specify at least one recipient first");
                return;

            }

            state = "DATA";

            messageLines = [];
            messageSize = 0;

            reply(354, "End data with <CRLF>.<CRLF>");

            return;

        }

        // ---------------------------------
        // UNKNOWN COMMAND
        // ---------------------------------

        reply(500, "Command not recognized");

    }


    // ---------------------------------
    // 7. EMAIL DATA HANDLER
    // ---------------------------------

    async function handleMessageData(line) {

        // A single dot terminates the DATA section.
        if (line === ".") {
            if (messageTooLarge) {
                state = "READY"
                reply(552, "Message exceeds development size limit")
                resetTransaction()
                return
            }


            console.log("\n========== EMAIL RECEIVED ==========");

            try {
                const raw = messageLines.join("\r\n")
                const { id } = await saveMessage({ from: mailFrom, recipients: [...recipients], raw })



                state = "READY";
                reply(250, `Message accepted (${id})`);
                console.log("From:", mailFrom);
                console.log("To:", recipients);

                console.log("\nMessage:");

                console.log(messageLines.join("\r\n"));

                console.log("====================================\n");

                resetTransaction();
            } catch (err) {
                state = "READY"
                reply(451, "Requested action aborted: local error in processing");
                resetTransaction()
                console.log("[ERROR] Could not save message ", err)
            }



            return;

        }

        // SMTP dot-unstuffing:
        // "..hello" becomes ".hello"
        if (line.startsWith("..")) {
            line = line.slice(1);
        }

        messageSize += Buffer.byteLength(line, "utf8") + 2;

        if (messageSize > MAX_MESSAGE_SIZE) {
            messageTooLarge = true
            messageLines.length = 0

            // state = "READY";

            // reply(552, "Message exceeds development size limit");

            return;

        }

        messageLines.push(line);

    }

    // ---------------------------------
    // 8. INCOMING DATA
    // ---------------------------------

    socket.on("data", async (data) => {
        socket.pause()
        buffer += data;
        if (closing) {
            socket.end()
            return
        }
        // Process complete CRLF-terminated lines.
        try {
            while (!closing) {
                if (closing) return
                const lineEnd = buffer.indexOf("\r\n");

                if (lineEnd === -1) {
                    break;
                }

                const line = buffer.slice(0, lineEnd);

                buffer = buffer.slice(lineEnd + 2);

                if (Buffer.byteLength(line, "utf8") + 2 >
                    MAX_LINE_LENGTH) {

                    reply(500, "Line too long");
                    closing = true
                    socket.end();
                    return;

                }

                if (state === "DATA") {

                    await handleMessageData(line);

                } else {

                    handleCommand(line);

                }

                if (closing || socket.destroyed) {
                    return;
                }

            }

        } catch (err) {
            console.error("[SMTP] Unexpected data error:", err)
        } finally {
            if (!closing && !socket.destroyed) {
                socket.resume();
            }
        }

        // Protect against an incomplete line growing forever.
        if (Buffer.byteLength(buffer, "utf8") >
            MAX_LINE_LENGTH) {

            reply(500, "Incomplete line too long");
            closing = true
            socket.end();

        }

    });

    // ---------------------------------
    // 9. CONNECTION EVENTS
    // ---------------------------------

    socket.on("end", () => {

        console.log("[SMTP] Client ended connection");

    });

    socket.on("close", () => {

        console.log("[SMTP] Connection closed");

    });

    socket.on("error", (error) => {

        console.error("[SMTP] Socket error:", error.message);

    });

    socket.setTimeout(IDLE_TIMEOUT_MS);

    socket.on("timeout", () => {
        if (closing) return;
        closing = true;
        reply(421, "Connection timed out");
        socket.end();
    });

    // ---------------------------------
    // 10. INITIAL GREETING
    // ---------------------------------

    reply(220, "DakGhor SMTP Service Ready");

}
