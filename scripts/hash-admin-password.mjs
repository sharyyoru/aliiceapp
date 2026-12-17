#!/usr/bin/env node
// Prints a scrypt hash for an aliice admin password, in the format the admin
// login expects. Use it only if the reset email can't be delivered:
//
//   node scripts/hash-admin-password.mjs
//   (type the password, press Enter; it is not shown)
//
// Then, in the Supabase SQL Editor:
//   update public.admin_users
//   set password_hash = '<printed hash>', password_changed_at = now()
//   where email = '<admin email>';
//
// The password itself never leaves your computer.
import { randomBytes, scryptSync } from "node:crypto";
import readline from "node:readline";

const N = 16384, R = 8, P = 1, KEY_LEN = 64;

function readHidden(prompt) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => { if (s.startsWith(prompt)) process.stdout.write(prompt); };
    rl.question(prompt, (answer) => { rl.close(); process.stdout.write("\n"); resolve(answer); });
  });
}

const password = await readHidden("New admin password: ");
if (password.length < 12) {
  console.error("Use at least 12 characters.");
  process.exit(1);
}
const salt = randomBytes(16);
const hash = scryptSync(password, salt, KEY_LEN, { N, r: R, p: P, maxmem: 64 * 1024 * 1024 });
console.log(["scrypt", N, R, P, salt.toString("base64"), hash.toString("base64")].join("$"));
