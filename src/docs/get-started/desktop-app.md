# The Sovrium App

> The desktop app: make an app by describing your business to an AI, on this computer or with your own account, and watch it change beside the chat.

Use when the person asks: "make me an app for my business without code", "how do I start with the Sovrium app", "can the AI run on my computer", "how do I change my app by asking", "how do I open my other app".

The app is one window per app: a chat panel on the left, the app itself on the right. The person types what they want; the AI changes the app through Sovrium's typed operations, and the app on the right runs the new version once the change is saved. Every app is a folder holding one ordinary Sovrium configuration file, which runs unchanged under `sovrium start`, in Docker or on a server.

## Install it

Download the installer from the [download page](https://sovrium.com/download): a `.dmg` for macOS (Apple silicon or Intel), a per-user installer for Windows, an AppImage or a `.deb` for Linux. The engine is inside the app; a `sovrium` command already on the PATH is left alone. **Troubleshooting: the Sovrium App** explains each install warning.

## The first run

1. **Welcome** opens in the computer's language, French or English, switchable there, with three ways to start.
   - **From a tool used today** lists the tools Sovrium reads, each saying what comes across. A tool with an export file offers it first; a tool Sovrium connects to asks for an access token, used once and kept nowhere, and the ID of what to bring over. The import can be cancelled, leaving no app; it ends with what came across, what did not and why.
   - **From a ready-made app** lists apps by need, their records labelled as samples.
   - **From a description** makes a blank app the conversation builds.
2. **The AI choice**: one line first says the own key works best to build a whole app, then Sovrium Cloud AI. Then, in this order: "With my own account" (a key the person has with Anthropic, OpenAI, Mistral, Google, or any service speaking the OpenAI protocol), "On this computer" (a local model, labelled "Private and safe, best for small changes"), and Sovrium Cloud AI, marked "Available soon": it cannot be chosen yet, and links to its waiting list. Nothing is chosen in advance, and no price appears anywhere.
3. **A local model** is proposed by the computer's memory, with its licence and, when it has one, its measured score in the desktop builder (tasks completed and safety checks passed): under 16 GB none, and the own account is offered; with 16 GB the default; with 24 GB or more the largest. It runs through Ollama. Without Ollama, "Get Ollama" opens its download page and the step notices the install. The download shows its progress, can be stopped and continued, and resumes by itself when Sovrium reopens; Settings names the model once it is ready.
4. **The app is made at once**, blank, in a new folder under `Documents/Sovrium`, and shows in the same window. The person describes their business; the AI builds the first version. While the model downloads, the chat says the AI is not ready yet; once it is ready, the chat says so until the first message is sent. When the app opens with no AI chosen, for instance after a download stopped before it finished, the chat proposes the models again, and choosing one carries the download on from where it stopped.

## Ask for a change

- The AI shows each step in plain words as it works, and asks one question at a time, with likely answers to choose from.
- Every request ends: with the AI's last words, with what was done before a **Stop**, or with a plain error. When the AI cannot make the change, the chat says what it understood, or what it made, what it could not make with what the app has now, and one request to try instead; the message box is free again.
- A change that would delete or alter records, or show them to anyone, opens a confirmation card that counts what is at stake. Nothing is written before the yes. When Sovrium cannot count, the card says "an unknown number" and still asks.
- **Stop** answers at once, even while the AI is answering; a change being written finishes. One message says what was done, or that nothing was changed, and your request goes back in the message box: send it again to carry on. When something was kept, **Go back to before this request** returns to the checkpoint made before it.
- Each change gets a card with **Show me**, which opens the page where it is visible, and **Undo**. Opened again later, the conversation shows its earlier cards: **Show me** still opens the page, and going back to before a change goes through History's confirmation.

## Context and History

- **Context** lists the words and rules of the business the AI has learned with this app, so a later request using them is understood.
- A word or a rule you state is kept by your app; the chat confirms it with "Remembered: …" and you find it in the Context tab.
- **History** lists every change in business words, newest first, with its date and whether it touched data. Each checkpoint, made by the person or by Sovrium before a request, offers **Go back**, after a confirmation.
- **Hide the panel** folds it to a narrow rail with the app's logo, Chat, Context and History. A tab on the rail opens the panel on that tab, and **Show the panel** opens it on Chat.

## Your apps and several windows

- The app's name at the top of the panel opens "Your apps": each app with its logo and name, which one is open elsewhere, **Rename this app…**, then **New app…** and **Open an app I already have…**.
- **New app…** opens Welcome in a new window; with an AI already chosen it skips the AI step. **Open an app I already have…** shows the computer's folder picker.
- Each app runs in its own window and keeps running beside the others; closing a window stops only that app. The AI choice holds for every app: the key is entered once.

## Open from a link

A `sovrium://new` link opens a ready-made app, a published configuration or a starter app, once the person agrees: **The Sovrium App: Open From a Link**.

## Constraints

- A key goes in the AI choice, never in the chat: a key pasted or typed into the message box is held on this computer and never reaches the AI.
- Going back returns how the app is built. Records added since stay; when going back would delete records or values, the card counts them and says it cannot be undone.
- The browser opens only Sovrium's own addresses and Ollama's download page.
- On Windows no AI on this computer is offered yet. A local AI chosen there earlier is kept, and the chat and Settings say to choose another AI. The same goes for your own server kept at an address on this computer, such as `http://localhost:1234/v1`.

## Prove it live

After the first run, `Documents/Sovrium/New app` holds the configuration, and `sovrium validate` run on it passes. Asking "add a due date to invoices" shows the step, then a change card whose **Show me** opens the invoices page with the new date.

## Next steps

- **The Sovrium App: Settings**: renaming the app, the AI in use, the language and updates.
- **The Sovrium App: Open From a Link**: starting from a `sovrium://` link.
- **Undo and Reset**: the history, and going back a version.
- **Troubleshooting: the Sovrium App**: the install warnings, and a window that opens on nothing.
- **Quick Start**: the same first app, from the command line.
