# UMT LMS Helper (Unofficial)

See your own UMT LMS courses, deadlines, assignments, grades, announcements and files in Claude, and get help with weekly plans and exam revision.

This is an independent student project. It is not affiliated with or endorsed by the University of Management and Technology.

## What works where

| Where you use Claude | Study skill | Live LMS data |
| --- | --- | --- |
| Web and phone chat | Yes, from pages or screenshots you share | No |
| Claude Code | Yes | Yes, through this plugin (needs Node.js 20 or later) |
| Claude Desktop | Yes | With the separate desktop extension |

## Install

- **Claude on the web or desktop:** open https://claude.ai/plugins, choose Add > Add marketplace and paste `https://github.com/ibeproduction/umt-lms-claude-plugin`.
- **Claude Code:** `/plugin install umt-lms-unofficial --marketplace ibeproduction/umt-lms-claude-plugin`

## Use it

Ask "What is due this week on my LMS?", "Make me a weekly plan" or "Help me revise for my OS exam". In Claude Code, enter your LMS username and password (or a Moodle mobile web service key) when the plugin asks. Never type them in a chat.

## What it runs, sends and stores

- It runs one local program, `server/index.mjs`, with Node.js. It has no other dependencies.
- It sends your username and password, or your key, only to https://lms.umt.edu.pk to sign in, and then requests your own LMS data from the same address.
- It is read-only on the LMS. It cannot submit work, attempt quizzes, post or change anything.
- When you ask for a course file, it saves the file in your Downloads folder and never overwrites one.
- LMS data that Claude reads becomes part of your Claude conversation. The plugin has no server, analytics or tracking of its own.

## If sign-in fails

The plugin needs Moodle's mobile app service. If your login works on the website but not here, the university may have that service switched off. Only UMT's Office of Technology Enablement can change that.
