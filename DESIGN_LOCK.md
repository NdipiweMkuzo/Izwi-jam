# IZWI JAM approved design lock

The only approved production design is the colourful African-inspired welcome screen with a dark music studio, recording orb, instrument tiles, AI generation progress and finished-track player.

Canonical implementation:
- `index.html`
- `styles.css`
- `app.js`

Do not restore old HTML/CSS layouts from earlier commits or branches. If the design changes, update these canonical files in a reviewed change and increment the service-worker cache key in `sw.js`.

The repository's Git history is retained for traceability. Replacing the live canonical files removes the old design from the current application; GitHub's immutable commit history may still contain earlier versions.
