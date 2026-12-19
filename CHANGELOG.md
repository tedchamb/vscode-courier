# Changelog

## 0.1.1

- Large print jobs now render in a worker. Printing a selection reads only those lines, and commands that do not need syntax highlighting start without loading the language grammars.
- For large Markdown documents, Courier offers to print the source instead. Use **Print Selection…** to render a smaller section.
- Markdown images load in parallel. Courier asks before leaving out local images that exceed 20 MiB each or 32 MiB of encoded images per document. For larger standalone images, use **Open in Local App**.
- Cancelling the save dialog or printer picker avoids loading the file. Download notifications no longer hold on to completed transfers.
- Printer discovery on macOS and Linux now uses one CUPS query. Local launcher helpers have a timeout and bounded error messages.
- Courier removes temporary copies older than a day while it is running. Use **Save As** to keep changes to a local copy.
- Updated the development toolchain to use a patched version of `minimatch`.

## 0.1.0

- Initial release.
- `Courier: Download to This Computer…` saves the active document, or a file picked from a context menu, through this computer's own save dialog. Works for files outside the workspace, untitled and virtual documents, images, PDFs and notebooks, and includes unsaved changes.
- `Courier: Print…` and `Courier: Print Selection…` print through the browser's print dialog on this computer: highlighted code with line numbers, rendered Markdown, images. Other documents (PDFs, office files) open in their local app to print from there.
- `Courier: Send to Printer…` prints straight to a printer picked from a list (CUPS on macOS and Linux, PowerShell on Windows).
- `Courier: Open in Local App` opens documents, images and media in their default app on this computer.
