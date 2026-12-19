# Courier

Print and download the documents you have open in a Codespace, or any other remote window (SSH, Dev Containers, WSL, Tunnels), using the printers and disk of the computer you are sitting at.

When VS Code is connected to a remote machine, the files you edit live over there. The Explorer can download files that are in the workspace tree, but there is no way to print, and nothing at all for documents outside the tree: a log you opened from `/tmp`, an untitled scratch buffer, a diff, a file from another folder on the codespace. Courier covers those.

## Usage

Run the commands from the Command Palette under the **Courier:** prefix, or right-click an editor tab. **Print…** and **Print Selection…** are also in the editor's context menu, and **Print…** and **Open in Local App** in the Explorer's.

<img src="images/screenshots/commands.png" width="634" alt="The Command Palette filtered to Courier: Download to This Computer…, Open in Local App, Print… and Send to Printer…">

| Command | What it does |
| --- | --- |
| **Download to This Computer…** | Saves the document through your system's own save dialog (starting in `Downloads`, then wherever you saved last). Works for anything open in an editor: files outside the workspace, untitled and read-only documents, diffs, images, PDFs, notebooks. Unsaved changes are included. |
| **Print…** | Opens a print-ready page of the document in your browser, with its print dialog up, so you can pick any printer on this computer (or *Save as PDF*). Code gets syntax highlighting and line numbers, Markdown is printed rendered, images as images. PDFs and office documents open in their app on this computer, to print from there. |
| **Print Selection…** | The same, for the selected lines only. They keep their line numbers. |
| **Send to Printer…** | Pick a printer from a list and print right away, no dialog. Your last printer is at the top. |
| **Open in Local App** | Opens a temporary copy of a PDF, image, office document or media file in its default app on this computer. Use **Save As** to keep edits, or **Download to This Computer…** for a permanent copy. |

### What it looks like

Pages from **Print…**, as they come out of the printer. Code keeps its colors and line numbers, Markdown is rendered, and the header says which file it is and where it lives.

<p>
  <img src="images/screenshots/print-code.png" width="49%" alt="A printed TypeScript file with syntax highlighting and line numbers, under a header with the file name, its path in a codespace and the date">
  <img src="images/screenshots/print-markdown.png" width="49%" alt="A printed Markdown file, rendered with headings, a numbered list, a table and a code block">
</p>

**Send to Printer…** lists the printers on your computer: the one you used last, then your default, then the rest.

<img src="images/screenshots/send-to-printer.png" width="634" alt="Send to Printer listing three printers, with the default one first">

Once **Download to This Computer…** has saved the document through your system's save dialog, it offers to show you the file.

<img src="images/screenshots/download.png" width="744" alt="A notification saying build.log was downloaded to ~/Downloads, with Reveal in Finder and Open buttons">

## How it works

Courier is a *UI extension* (`"extensionKind": ["ui"]`). When your window is connected to a remote, VS Code runs it on your computer rather than on the remote, so it can reach local printers, apps and folders. It reads documents through VS Code: the editor's text, so unsaved changes come along, or the remote file system for saved files and binaries. That is why a document does not need to be in the workspace tree.

- **Download** gives VS Code's save dialog a `file:` path, which makes VS Code show your operating system's dialog instead of the remote file picker. Saved files are copied byte for byte, keeping their encoding, BOM and line endings. Unsaved and untitled documents are encoded with the document's own encoding.
- **Print** writes a self-contained web page to a temporary folder and opens it in your browser, which brings up the print dialog. The page cannot reach the network (except for `https` images in Markdown, as in the Markdown preview), and the only script it runs is the one that opens the print dialog. In Chrome and Edge, every printed page gets the file name and page number in its footer.
- **Send to Printer** uses CUPS (`lpstat` and `lp`) on macOS and Linux, and PowerShell (`Out-Printer`) on Windows.
- **Open in Local App** only hands documents, images and media to local apps, never scripts, executables or installers, so a file from the remote cannot run code on your computer.
- Print pages and copies for local apps are written to `vscode-courier` in your temporary folder. When Courier starts and hourly while it runs, it removes jobs older than a day.

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| `courier.download.defaultFolder` | `""` | Folder the download dialog opens in. Empty uses the folder you last downloaded to (`Downloads` the first time). `~` is expanded. |
| `courier.print.lineNumbers` | `true` | Print line numbers next to code and text. |
| `courier.print.syntaxHighlighting` | `true` | Color code by language. |
| `courier.print.header` | `true` | Print the file name, where it lives and the date above the document. |
| `courier.print.fontSize` | `9` | Font size for printed code and text, in points. |
| `courier.print.fontFamily` | `""` | Font for printed code. Empty uses `editor.fontFamily`. |
| `courier.print.markdown` | `"rendered"` | Print Markdown `rendered` (like the preview) or as `source`. |
| `courier.print.browser` | `""` | Browser for the print page. Empty uses your default browser. On macOS give the app name (`Google Chrome`, `Safari`); elsewhere the browser's path or command. |
| `courier.sendToPrinter.cupsOptions` | `["cpi=12", "lpi=7"]` | Options for `lp -o` on macOS and Linux, for example `sides=two-sided-long-edge` or `media=A4`. |

Want a keyboard shortcut? Bind any of `courier.print`, `courier.printSelection`, `courier.sendToPrinter`, `courier.download` or `courier.openLocally` in *Keyboard Shortcuts*.

## Limits

- Courier needs VS Code desktop 1.100 or later. It has to run on your computer, so it is not available in VS Code for the Web (including Codespaces opened in the browser).
- **Send to Printer** prints text, plus PDFs and common images on macOS and Linux. On Windows it prints text only, in the printer's default font. Use **Print…** for everything else.
- Markdown is rendered by VS Code's own renderer, with local images included and math drawn by the browser. Things the preview draws with scripts, such as diagrams from other extensions, print as text.
- Courier offers to print the source for Markdown over 1 million characters, or from 64,000 characters when it contains code fence markers. To render a smaller section, select it and use **Print Selection…**.
- **Print…** accepts images up to 20 MiB each. Markdown can include up to 32 MiB of encoded local images per document, counting repeated images. Courier asks before printing without images that exceed these limits. For a larger standalone image, use **Open in Local App** and print from there.
- For notebooks and custom editors with unsaved changes, **Download** saves the last saved version (and says so).

## Installing

Courier is not on the Marketplace yet. Install the `.vsix` from the [latest release](https://github.com/tedchamb/vscode-courier/releases/latest) into your **local** VS Code (not inside the codespace):

```bash
curl -LO https://github.com/tedchamb/vscode-courier/releases/latest/download/courier.vsix
code --install-extension courier.vsix
```

To build it yourself instead, run `npm install` and `npm run package`, then install the `.vsix` it makes.

Then connect to a codespace as usual. In the Extensions view, Courier shows under *Local - Installed* and keeps running on your computer.

## Development

```bash
npm install
npm run compile            # type-check, and build the tests into out/
npm run bundle             # bundle the extension into dist/ (npm run watch to rebuild on change)
npm run test:unit          # pure-Node tests for naming, highlighting, page building and printer parsing
npm run test:integration   # downloads VS Code and runs the commands in it
```

Press `F5` in VS Code to launch an Extension Development Host with the extension loaded.

### Releases

After CI passes on Linux, macOS and Windows, a push to `main` that changes the extension, its build inputs or its dependencies (including the lockfile) publishes a [GitHub Release](https://github.com/tedchamb/vscode-courier/releases). Documentation, screenshots, tests and repository tooling alone do not trigger a release. Pull requests build and test without publishing.

CI assigns the next patch version in the build checkout, not by pushing another commit to `main`. It counts release-affecting first-parent commits since the previous stable tag, so failed or superseded builds can leave gaps. The release tag and VSIX carry the published version; the checked-in manifest is the development baseline. Both `courier-<version>.vsix` and `courier.vsix` are the same tested artifact.

Linux CI runs the integration tests against the unpacked production VSIX. If publishing fails, check for an incomplete draft on GitHub, then re-run the failed job on the original `main` run. CI skips versions already published or superseded and refuses to reuse a tag from a different commit.

## License

MIT
