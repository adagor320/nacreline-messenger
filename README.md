# Nacreline — P2P Messenger

A no-install, browser-based peer-to-peer messenger with direct messages, group chats, audio rooms, video calls, local history, backup/restore, and GitHub-backed ZIP updates.

## Run Nacreline

1. Download the repository ZIP from the **Code → Download ZIP** button, or use the updater inside Nacreline.
2. Extract the ZIP to a folder.
3. Keep `index.html`, `nacreline.css`, and `nacreline.js` together.
4. Open `index.html` in a recent browser.

Nacreline is designed to run without Python or a separate installer on Chromebook, macOS, Windows, and Linux. Camera and microphone access still depend on browser permissions and secure-context rules. Some browsers allow camera/mic access from local files; others may require serving the folder from localhost or HTTPS.

## Text chat and connections

Create a direct message or group, then share an invite code. Text messages are relayed through the existing peer-to-peer WebRTC data-channel mesh. Nacreline now uses ntfy.sh as a lightweight signaling and presence relay to help peers renegotiate after reopening the app. Chat messages and call media still travel over WebRTC peer connections. Because the signaling relay uses public topic names, connection metadata and SDP signaling may be visible to anyone who discovers the topic; do not treat signaling metadata as end-to-end private. Signal messages are sent with relay caching and Firebase forwarding disabled. Nacreline uses public STUN servers by default. A TURN server can be configured in connection settings when direct peer connections fail on a restrictive network.

## Server spaces, channels, roles and join codes

Create a server from the **Server Spaces** area in the left sidebar. New servers start with a **# general** text channel, a **Lounge** voice channel, and a **Stage** video channel. Add more text, voice, or video channels with the **＋** beside the channel heading. Voice rooms can only be joined from voice channels, and camera streams can only be started or watched in video channels; direct messages and ordinary text channels do not offer media calls.

Server invites include the channel directory. Each server also has a reusable 10-character join code. A person entering that code sends a join request through the public ntfy.sh relay; the server owner's Nacreline tab must be open and online to create a fresh WebRTC offer for each join. If the owner is offline or the relay is unavailable, use the normal invite/reply code flow instead. The 6-character short code remains a one-time connection shortcut.

The server creator's browser is the **master for server metadata**: it keeps the authoritative copy of the server name, channel list, roles and ban list in its own local browser storage. Members request the current metadata from the owner when they connect; requests and owner responses can be relayed across the connected peer mesh. Each member keeps a local cached copy for use while the owner is offline. This is not a hosted database: the owner's browser is not always online, members cannot get new metadata updates when it is offline, and chat history is not stored centrally.

Server roles include **owner**, **admin**, **moderator** and **member**. The owner can assign roles and permanently ban members; admins and moderators can kick, temporarily ban (from 1 minute to 7 days), unban permanent or temporary bans, and mute/unmute members. A timed mute blocks server messages and voice/video participation until it expires. These are cooperative client-side controls, not tamper-proof moderation: metadata and role messages are accepted from the claimed owner/role identity but are not cryptographically signed, and this P2P app has no trusted server that can enforce permissions against a modified or malicious client. There are no server-side audit logs or account authentication.

Nacreline server spaces are peer-to-peer groups, not always-on hosted servers. Members need to be online to exchange messages and media. There is no central message database, guaranteed offline delivery, or SFU. Voice and video still use peer-to-peer mesh connections, so device and bandwidth use increase as more people join media rooms.

## Notifications and file attachments

Enable browser notifications in **Settings** to receive desktop alerts for new messages. You can limit alerts to messages that mention your display name using `@name`; `@everyone` and `@here` are also treated as mentions. Notification display depends on browser permission and whether the browser allows notifications for the way Nacreline was opened. A subtle sound can be enabled as a fallback.

Attach up to four files to a message. The current limit is **5 MB per file** and **10 MB total per message**. Message authors can remove their own messages and attachments; server owners, admins and moderators can also delete messages and individual attached files from server channels. Deletions sync to connected peers and are retained in local history tombstones so later message-history sync does not restore deleted content. Files are sent in small chunks over the existing WebRTC data channels and are saved locally in IndexedDB. If IndexedDB is unavailable or its attachment write fails, files up to 180 KB can use a localStorage fallback. An interrupted transfer may need to be retried; attachments are not hosted or delivered while the sender is offline. JSON backups include locally stored attachment bytes up to **18 MB total**. Files omitted because of this cap or missing local data are reported when exporting. Import restores attachment bytes where the browser's storage permits; the small-file localStorage fallback cannot restore files larger than 180 KB when IndexedDB is unavailable.

## Customization and local recovery

Settings include dark, light and system themes, an accent color, compact or comfortable message spacing, larger message text, desktop notifications, mention-only alerts and notification sound. Conversations and server metadata are saved in localStorage with an IndexedDB recovery copy. When IndexedDB is available, attachment blobs use a separate object store; small files can fall back to localStorage if it is not.

## Device profile codes

Each browser profile gets a stable, readable device code. Its first letter identifies the browser family (for example, **C** for Chrome, **E** for Edge, **F** for Firefox, **S** for Safari, **O** for Opera, **A** for Samsung Internet, and **B** for other browsers); the second is **P** for a personal profile or **M** for an organization-managed profile. The code appears in your profile settings and beside your name in conversation member lists. It is generated once and stored in that browser's local storage.

For privacy and browser-security reasons, a website cannot read the account signed in to Chrome, Safari, or another browser, and it cannot reliably detect whether an account is organization-managed. Choose the managed marker yourself in **Your profile & data**. The code is local to that browser profile: it is not a hardware serial number, does not prove account ownership, and changes if site data is cleared or you use a different browser profile. Nacreline keeps its existing internal member IDs and random connection/message identifiers so saved conversations, server roles, and peer-to-peer routing continue to work.

## Voice rooms

Open a conversation and select **Voice**. The browser asks for microphone permission. Participants can join the same voice room, mute their microphones, deafen playback, and use **Leave voice chat** to leave voice independently of text chat.

Voice audio is peer-to-peer mesh. Each participant connects directly to other active voice participants, so larger rooms use more device and network resources.

## Video calls and screen sharing

Open a conversation and select **Go live** to publish your camera and microphone. Use **Share screen** in the video room to share a screen or application window when the browser supports the Screen Capture API. The browser prompts for screen selection and permission; screen sharing normally requires HTTPS or localhost. Stop sharing from the same control, or leave the video session. To watch someone else, use **Watch stream** when it appears; watching does not request camera or microphone permission. Viewers can stop watching independently. Streamers can mute their microphone, stop showing video (which releases the camera while keeping call audio connected), turn the camera back on, or leave the live session without leaving text chat.

Video and audio media are sent directly between participants using WebRTC peer connections negotiated over the conversation's existing data-channel network. Group video uses a peer-to-peer mesh, not a media server, so bandwidth and CPU use grow with the number of participants. Nacreline does not record or store call media.

For best results, use a recent Chrome, Edge, Firefox, or Safari browser with camera/microphone permission. Screen sharing availability varies by browser and secure-context rules; when unavailable, camera video remains the fallback. If a local `file://` launch blocks media devices, use the browser's supported secure context (for example, localhost or HTTPS).

The call controls now appear in a persistent lower-left dock inspired by Fluxer. Both people must use the updated app for automatic reconnect to work. The call panels use compact participant/video layouts. **Leave voice chat** ends only the voice session; **Stop showing video** turns off the camera while keeping call audio active.


## Sidebar layout and fullscreen video

Use the two sidebar controls in the top bar to collapse or reopen the conversations sidebar and the members sidebar independently. Their visibility is remembered in this browser. On narrower screens, the members panel is hidden to preserve workspace width, and the mobile navigation button opens the conversations drawer.

Each participant video tile has a fullscreen control in its upper-right corner. Nacreline uses the browser Fullscreen API where available and falls back to a full-window video overlay when native fullscreen is not supported. In fullscreen, a chat panel appears on the right with recent messages and a message box; use its arrow control to collapse it to a slim tab or expand it again. The chat stays in sync with the conversation, and you can send text without leaving fullscreen. Press Escape or use the video control to leave fullscreen.

## Updates

The app checks [version.json](version.json) at startup and periodically while online. When a newer version is available, choose **Download ZIP update**. The browser opens the GitHub ZIP package because a local browser app cannot overwrite its own files.

Extract the new ZIP into a new folder. Keep `index.html`, `nacreline.css`, and `nacreline.js` together, then open the new `index.html`. Your chat history remains in browser storage, but export a backup before changing devices or clearing browser data.

GitHub repository: [adagor320/nacreline-messenger](https://github.com/adagor320/nacreline-messenger), branch `main`.

## Data and privacy

- Conversations are saved in the browser using localStorage with an IndexedDB recovery copy.
- Export a JSON backup before clearing browser data or moving to another browser/device.
- Chat history remains local; it is not synchronized or backed up to this repository.
- Voice and video media are streamed to connected participants and are not recorded by Nacreline.
- Never commit private conversations, invite codes, TURN credentials, or account credentials.
