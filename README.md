# Orbit — P2P Messenger

A no-install, browser-based peer-to-peer messenger with direct messages, group chats, audio rooms, video calls, local history, backup/restore, and GitHub-backed ZIP updates.

## Run Orbit

1. Download the repository ZIP from the **Code → Download ZIP** button, or use the updater inside Orbit.
2. Extract the ZIP to a folder.
3. Keep `index.html`, `styles.css`, and `app.js` together.
4. Open `index.html` in a recent browser.

Orbit is designed to run without Python or a separate installer on Chromebook, macOS, Windows, and Linux. Camera and microphone access still depend on browser permissions and secure-context rules. Some browsers allow camera/mic access from local files; others may require serving the folder from localhost or HTTPS.

## Text chat and connections

Create a direct message or group, then share an invite code. Text messages are relayed through the existing peer-to-peer WebRTC data-channel mesh. Orbit now uses ntfy.sh as a lightweight signaling and presence relay to help peers renegotiate after reopening the app. Chat messages and call media still travel over WebRTC peer connections. Because the signaling relay uses public topic names, connection metadata and SDP signaling may be visible to anyone who discovers the topic; do not treat signaling metadata as end-to-end private. Signal messages are sent with relay caching and Firebase forwarding disabled. Orbit uses public STUN servers by default. A TURN server can be configured in connection settings when direct peer connections fail on a restrictive network.

## Server spaces and channels

Create a server from the **Server Spaces** area in the left sidebar. New servers start with a **# general** text channel, a **Lounge** voice channel, and a **Stage** video channel. Use the **＋** beside the channel heading to add more text, voice, or video channels.

Use **Invite** while viewing any channel in a server to create an invite that includes the server name and its channel directory. People who join receive the same channels. New channel directories are shared with online server members, and server channel messages keep separate histories. Exported backups include server and channel metadata.

Orbit server spaces are peer-to-peer groups, not always-on hosted servers. The server directory is replicated between members; a shared WebRTC data-channel connection carries traffic for the server's channels, while channel histories and voice/video rooms remain separate. Members need to be online to exchange messages and media. There is no central server retaining messages for offline users, and this version does not include server roles, moderation permissions, or guaranteed offline delivery. Voice and video still use peer-to-peer mesh connections, so device and bandwidth use increase as more people join media rooms.

## Voice rooms

Open a conversation and select **Voice**. The browser asks for microphone permission. Participants can join the same voice room, mute their microphones, deafen playback, and use **Leave voice chat** to leave voice independently of text chat.

Voice audio is peer-to-peer mesh. Each participant connects directly to other active voice participants, so larger rooms use more device and network resources.

## Video calls

Open a conversation and select **Go live** to publish your camera and microphone. To watch someone else, use **Watch stream** when it appears; watching does not request camera or microphone permission. Viewers can stop watching independently. Streamers can mute their microphone, stop showing video (which releases the camera while keeping call audio connected), turn the camera back on, or leave the live session without leaving text chat.

Video and audio media are sent directly between participants using WebRTC peer connections negotiated over the conversation's existing data-channel network. Group video uses a peer-to-peer mesh, not a media server, so bandwidth and CPU use grow with the number of participants. Orbit does not record or store call media.

For best results, use a recent Chrome, Edge, Firefox, or Safari browser with camera/microphone permission. If a local `file://` launch blocks media devices, use the browser's supported secure context (for example, localhost or HTTPS).

The call controls now appear in a persistent lower-left dock inspired by Fluxer. Both people must use the updated app for automatic reconnect to work. The call panels use compact participant/video layouts. **Leave voice chat** ends only the voice session; **Stop showing video** turns off the camera while keeping call audio active.

## Updates

The app checks [version.json](version.json) at startup and periodically while online. When a newer version is available, choose **Download ZIP update**. The browser opens the GitHub ZIP package because a local browser app cannot overwrite its own files.

Extract the new ZIP into a new folder. Keep `index.html`, `styles.css`, and `app.js` together, then open the new `index.html`. Your chat history remains in browser storage, but export a backup before changing devices or clearing browser data.

Configured repository: [adagor320/p2p-messenger](https://github.com/adagor320/p2p-messenger), branch `main`.

## Data and privacy

- Conversations are saved in the browser using localStorage with an IndexedDB recovery copy.
- Export a JSON backup before clearing browser data or moving to another browser/device.
- Chat history remains local; it is not synchronized or backed up to this repository.
- Voice and video media are streamed to connected participants and are not recorded by Orbit.
- Never commit private conversations, invite codes, TURN credentials, or account credentials.
