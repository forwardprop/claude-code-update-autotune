# Records docs/demo.gif with VHS v2 (https://github.com/charmbracelet/vhs).
# Only demo mode is used: cc-tune demo makes a throwaway folder with a
# made-up settings file, and every --demo command reads and writes only that
# folder. Your real ~/.claude and ~/.cc-tune are never touched.
#
#   vhs docs/demo.tape      # needs cc-tune and ffmpeg on PATH
#
# Never add --publish: it uploads the GIF to a public site.

Output docs/demo.gif

Require cc-tune

Set Shell "bash"
Set FontFamily "DejaVu Sans Mono"
Set FontSize 15
Set Width 1300
Set Height 900
Set Padding 24
Set Theme "Catppuccin Mocha"
Set TypingSpeed 45ms
Set Framerate 24

Hide
Type `export PS1='$ ' PROMPT_COMMAND='' HISTFILE=/dev/null; cd "$(mktemp -d)"; clear`
Enter
Sleep 500ms
Show

# 1. Set up the demo folder (reads the real public changelog).
Type "cc-tune demo"
Sleep 500ms
Enter
Wait+Screen@30s /cc-tune demo --clean/
Sleep 3s
Ctrl+L

# 2. Detect the update and list suggestions, each tied to a changelog line.
Type "cc-tune --demo"
Sleep 500ms
Enter
Wait+Screen@30s /to preview and apply/
Sleep 8s
Ctrl+L

# 3. Preview, one approval, backup, apply.
Type "cc-tune --demo apply"
Sleep 500ms
Enter
Wait /\[y\/N\]\s*$/
Sleep 2s
Type "y"
Sleep 400ms
Enter
Wait /\$\s*$/
Sleep 3s

# 4. A security-sensitive change: y is not enough, you type yes.
Type "cc-tune --demo install-hook"
Sleep 500ms
Enter
Wait /skips\):\s*$/
Sleep 4s
Type "yes"
Sleep 400ms
Enter
Wait /\$\s*$/
Sleep 3s

# 5. Undo both change sets, newest first.
Type "cc-tune --demo undo"
Sleep 500ms
Enter
Sleep 2500ms
Type "cc-tune --demo undo"
Sleep 500ms
Enter
Sleep 4s
