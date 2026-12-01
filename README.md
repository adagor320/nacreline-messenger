# Orbit — P2P Messenger

A single-file, browser-based peer-to-peer messenger with direct messages, group chats, local history, backup/restore, and GitHub-backed update notifications.

## Use

Open `index.html` in a recent browser. The standalone app checks the public GitHub manifest at startup and every six hours while online.

## Update checker

Configured for:

- Repository: `adagor320/p2p-messenger`
- Branch: `main`
- Manifest: `version.json`
- App file: `index.html`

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
- Never commit private conversations or account credentials.

## Current version

See [version.json](version.json).
