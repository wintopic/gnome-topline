UUID ?= topline@wintopic.github.com
EXTENSION_DIR ?= $(HOME)/.local/share/gnome-shell/extensions/$(UUID)
ZIP ?= $(UUID).shell-extension.zip

.PHONY: validate schemas install zip clean

validate:
	glib-compile-schemas --strict --dry-run schemas

schemas:
	glib-compile-schemas schemas

install: validate
	mkdir -p "$(EXTENSION_DIR)/schemas"
	cp extension.js prefs.js stylesheet.css metadata.json "$(EXTENSION_DIR)/"
	cp schemas/*.xml "$(EXTENSION_DIR)/schemas/"
	glib-compile-schemas "$(EXTENSION_DIR)/schemas"
	@echo "Installed to $(EXTENSION_DIR)"

zip: schemas
	rm -f "$(ZIP)"
	zip -r "$(ZIP)" extension.js prefs.js stylesheet.css metadata.json schemas

clean:
	rm -f schemas/gschemas.compiled "$(ZIP)"
