# GitHub viewer checkpoint

The built-in **GitHub** menu is available from Home and the sidebar. The repository overview uses the Vela Design System 3.0 Product cards. The dedicated file view uses its Panel recipe, shared controls, typography, and light and dark Emerald Slate tokens.

## Windows verification

- `npm run features:build` and `npm --prefix features exec -- tsc --noEmit -p features/tsconfig.json` passed.
- `npm run github:smoke` passed in an isolated Windows profile. The fixture checks first-use browser sign-in, real Windows encryption, restore and token renewal across two app launches, loss of access, paginated personal and shared repos, link copying, text previews, folders, branch switching, and saving file and ZIP bytes. It also checks Vela appearance and search control spacing.
- The general `npm run smoke` reached the launcher and Whiteboard picture checks before a renderer script failed. The same failure reproduced with the `HEAD` launcher and smoke code and the unchanged Whiteboard bundle.

## Live verification

Configure the public Client ID and slug for a read-only, Device Flow GitHub App as described in [GitHub viewer setup](README.md#github-viewer-setup). Sign in once on Windows and install the app for a test personal private repo and an approved shared private repo. Check that both appear after refresh and that reopening Vela restores the session. Copy a repo URL, preview a file on a non-default branch, and open the saved file and branch ZIP.

GitHub's blob API serves the checked-in bytes, including Git LFS pointer files, up to 100 MB. Vela previews text files up to 256 KiB. [GitHub blob API](https://docs.github.com/en/rest/git/blobs#get-a-blob)

The viewer first shipped in Vela `1.1.0`.
