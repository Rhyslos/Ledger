# Ledger roadmap

Ideas that are planned but not built yet.

## Database viewer: more databases

SQLite is built in (open any `.db` or `.sqlite` file). Still to come:

- **LustQL** (`.lql`): Lust's own query language, still being designed in Lust. `.lql` files already open in Ledger with their own icon; highlighting and checking come once the language exists.
- DuckDB files, `.sql` dump files, and connections to PostgreSQL and MySQL servers.

## Veer

Veer (`.vr`), the language after Lust, is coming to Ledger in steps. Built so far:

- L1: colours, the Vr icon, New project › Veer program.
- L2: mistakes in Problems from `veer check --json` on every save, Run and the Tests panel.
- L3 (done): **installing and updating Veer** from Settings › Veer, downloading its release and checking it against SHA256SUMS.

Still to come:

- **A Veer guide** (`guides/veer.html`), kept up to date as Veer grows.

## Smaller ideas

- Live Server reloading when other programs change files, not only on save in Ledger.
- Publishing Ledger on winget, so installing it shows no SmartScreen warning.
- A default shortcut and a "+ New project" button in the explorer.
