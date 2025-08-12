import crypto from "crypto";

const SALT_LENGTH = 16;
const ITERATIONS = 120_000;
const KEY_LENGTH = 64;
const DIGEST = "sha512";

export function hashPassword(plain: string): string {
    const salt = crypto.randomBytes(SALT_LENGTH);
    const derived = crypto.pbkdf2Sync(plain, salt, ITERATIONS, KEY_LENGTH, DIGEST);
    return [
        "pbkdf2",
        DIGEST,
        ITERATIONS,
        salt.toString("hex"),
        derived.toString("hex"),
    ].join(":");
}

export function verifyPassword(plain: string, stored: string): boolean {
    const [alg, digest, iterStr, saltHex, hashHex] = stored.split(":");
    if (alg !== "pbkdf2" || digest !== DIGEST) return false;
    const iterations = Number(iterStr);
    if (!iterations || !saltHex || !hashHex) return false;
    const salt = Buffer.from(saltHex, "hex");
    const derived = crypto.pbkdf2Sync(plain, salt, iterations, Buffer.from(hashHex, "hex").length, digest);
    return crypto.timingSafeEqual(derived, Buffer.from(hashHex, "hex"));
}