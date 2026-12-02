# Orbit — P2P Messenger

A browser-based peer-to-peer messenger with direct messages, group chats, audio-only voice rooms, local history, backup/restore, and GitHub-backed update notifications.

## Use

Extract the ZIP and keep `index.html`, `styles.css`, and `app.js` together. Open `index.html` in a recent browser. The app checks the public GitHub manifest at startup and every six hours while online.

## Voice chat

Open a conversation and select **Voice**. The browser asks for microphone permission. Participants can join the same voice room, mute their microphones, deafen playback, and leave voice independently of text chat.

Voice uses WebRTC audio peer connections negotiated over the conversation's existing data-channel network. Audio is peer-to-peer mesh, so every participant needs a working connection to the other active voice participants. Larger rooms use more device/network resources. Microphone access depends on browser support, permission, and secure-context rules.

## Update checker

Configured for:

- Repository: `adagor320/p2p-messenger`
- Branch: `main`
- Manifest: `version.json`
- App file: `index.html` (with `styles.css` and `app.js` beside it)

The repository is public so the app can fetch raw files without a GitHub login or token. Do not store secrets, chat backups, TURN credentials, or invite codes here.

When a newer version is available, Orbit shows an update notification. Choose **Download update** to download the new HTML file. Replace your previous local copy manually; a browser-only HTML file cannot silently overwrite itself.

## Publish an update

1. Edit `index.html` and increment `APP_VERSION` near the start of its script.
2. Update `version.json` with the same version and release notes.
3. Commit both files to `main`.

Existing copies will detect the version change at their next check.

## Data and privacy

- Conversations are saved in the browser using localStorage with an IndexedDB recovery copy.
- Export a JSON backup before clearing browser data or moving to another browser/device.
- Chat history remains local; it is not synchronized or backed up to this repository.
- Voice audio is not stored by Orbit; it is streamed to connected participants while in a voice room.
- Never commit private conversations or account credentials.

## Current version

See [version.json](version.json).
