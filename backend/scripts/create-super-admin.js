import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import mongoose from "mongoose";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const backendDir = path.resolve(__dirname, "..");

export const DEFAULT_SUPER_ADMIN = {
    username: "SuperAdmin",
    password: "Admin@215#",
    email: "superadmin@panel.ddsoftware.in",
};

export function resolveEnvFilePath(explicitEnv = null) {
    if (explicitEnv) {
        return path.isAbsolute(explicitEnv) ? explicitEnv : path.resolve(backendDir, explicitEnv);
    }
    const prodEnvPath = path.join(backendDir, ".env.production");
    if (fs.existsSync(prodEnvPath)) {
        return prodEnvPath;
    }
    return path.join(backendDir, ".env");
}

export function parseCreateSuperAdminArgs(argv = process.argv.slice(2)) {
    const readFlag = (flag) => {
        const index = argv.indexOf(flag);
        return index !== -1 && argv[index + 1] && !argv[index + 1].startsWith("--") ? argv[index + 1] : null;
    };

    const explicitEnv = readFlag("--env") || (argv.includes("--dev") ? ".env" : argv.includes("--production") ? ".env.production" : null);

    return {
        username: (readFlag("--username") || DEFAULT_SUPER_ADMIN.username).trim(),
        password: (readFlag("--password") || DEFAULT_SUPER_ADMIN.password).trim(),
        email: (readFlag("--email") || DEFAULT_SUPER_ADMIN.email).trim().toLowerCase(),
        resetPassword: argv.includes("--reset-password"),
        envFile: resolveEnvFilePath(explicitEnv),
    };
}

/**
 * Ensures the Super Admin account exists in MongoDB.
 */
export async function createSuperAdminAccount(options = {}) {
    const {
        username = DEFAULT_SUPER_ADMIN.username,
        password = DEFAULT_SUPER_ADMIN.password,
        email = DEFAULT_SUPER_ADMIN.email,
        resetPassword = false,
    } = options;

    if (!username || !password || !email) {
        throw new Error("Username, password, and email are required.");
    }

    const { default: userModel } = await import("../src/models/user.model.js");
    const usernameLower = username.trim().toLowerCase();
    const existing = await userModel
        .findOne({ $or: [{ usernameLower }, { username }] })
        .select("_id username email role status");

    if (existing) {
        if (!resetPassword) {
            return {
                status: "already_exists",
                user: {
                    id: String(existing._id),
                    username: existing.username,
                    email: existing.email,
                    role: existing.role,
                    status: existing.status,
                },
            };
        }

        existing.username = username.trim();
        existing.email = email.trim().toLowerCase();
        existing.password = password;
        existing.role = "Super Admin";
        existing.status = "active";
        await existing.save();

        return {
            status: "updated",
            user: {
                id: String(existing._id),
                username: existing.username,
                email: existing.email,
                role: existing.role,
                status: existing.status,
            },
        };
    }

    const created = await userModel.create({
        username: username.trim(),
        email: email.trim().toLowerCase(),
        password,
        role: "Super Admin",
        status: "active",
    });

    return {
        status: "created",
        user: {
            id: String(created._id),
            username: created.username,
            email: created.email,
            role: created.role,
            status: created.status,
        },
    };
}

async function runCli() {
    const options = parseCreateSuperAdminArgs(process.argv.slice(2));
    if (fs.existsSync(options.envFile)) {
        dotenv.config({ path: options.envFile, override: true, quiet: true });
        console.log(`Loaded database configuration from ${path.basename(options.envFile)}.`);
    }

    const mongoUri = process.env.MONGO_URI?.trim();
    if (!mongoUri) {
        throw new Error(`MONGO_URI is not set in ${path.basename(options.envFile)} or environment.`);
    }

    await mongoose.connect(mongoUri, { serverSelectionTimeoutMS: 10000 });
    try {
        const result = await createSuperAdminAccount(options);
        if (result.status === "already_exists") {
            console.log(`Super Admin already exists (${result.user.username}, role: ${result.user.role}). Pass --reset-password to update credentials.`);
        } else if (result.status === "updated") {
            console.log(`Updated Super Admin account "${result.user.username}" (id: ${result.user.id}).`);
        } else {
            console.log(`Created Super Admin account "${result.user.username}" (id: ${result.user.id}).`);
        }
    } finally {
        await mongoose.disconnect();
    }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
    runCli().catch((error) => {
        console.error("Failed to create Super Admin:", error.message);
        process.exitCode = 1;
    });
}
