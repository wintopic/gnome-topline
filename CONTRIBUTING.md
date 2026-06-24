# Contributing

Thanks for taking a look at Topline.

## Development Setup

Install the extension from the working tree:

```sh
make install
gnome-extensions enable topline@wintopic.github.com
```

After changing JavaScript, CSS, metadata, or schemas, reload GNOME Shell or log out and back in before testing the new code.

## Checks

Run the schema validation before opening a pull request:

```sh
make validate
```

You can also create a local extension bundle:

```sh
make zip
```

## Pull Requests

- Keep changes focused.
- Match the existing GJS style.
- Avoid adding build-time dependencies unless the feature clearly needs them.
- Document user-facing behavior in `README.md` when it changes.
- Mention the GNOME Shell version you tested with.

## Plugins

External plugins run inside GNOME Shell, so they should be treated as trusted code. Plugin-related changes should keep the explicit trust and enable flow intact.
