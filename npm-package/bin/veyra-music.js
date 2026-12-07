#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { installVeyra, getLatestRelease } from "../lib/installer.js";

const command = process.argv[2] || "launch";

function launchLinux() {
    const result = spawnSync("veyra", [], { stdio: "inherit" });

    if (result.error) throw result.error;
    if (result.status !== 0) {
        throw new Error("Could not launch Veyra. Is it installed?");
    }
}

function launchWindows() {
    const appData = process.env.APPDATA;

    if (!appData) {
        throw new Error("Could not locate your Windows AppData directory.");
    }

    const shortcut = join(
        appData,
        "Microsoft",
        "Windows",
        "Start Menu",
        "Programs",
        "Veyra.lnk"
    );

    if (!existsSync(shortcut)) {
        throw new Error(
            "Veyra Start Menu shortcut was not found. Install Veyra first."
        );
    }

    const result = spawnSync(
        "cmd.exe",
        ["/d", "/s", "/c", `start "" "${shortcut}"`],
        { stdio: "inherit", windowsHide: true }
    );

    if (result.error) throw result.error;
    if (result.status !== 0) {
        throw new Error("Could not launch Veyra through its Start Menu shortcut.");
    }
}

async function main() {
    switch (command) {
        case "install":
        case "update":
            await installVeyra();
            break;

        case "version": {
            const release = await getLatestRelease();
            console.log(`Latest Veyra release: ${release.tag_name}`);
            break;
        }

        case "launch":
        case "":
            if (process.platform === "linux") {
                launchLinux();
            } else if (process.platform === "win32") {
                launchWindows();
            } else {
                throw new Error(`Unsupported operating system: ${process.platform}`);
            }
            break;

        case "help":
        case "--help":
        case "-h":
            console.log(`
            Veyra Music CLI

            Usage:
            veyra-music install    Install Veyra
            veyra-music update     Update Veyra
            veyra-music            Launch Veyra
            veyra-music version    Show latest release
            veyra-music help       Show help
            `);
            break;

        default:
            console.error(`Unknown command: ${command}`);
            console.error("Run 'veyra-music help' for usage.");
            process.exitCode = 1;
    }
}

main().catch(error => {
    console.error(`\nVeyra: ${error.message}`);
    process.exitCode = 1;
});
