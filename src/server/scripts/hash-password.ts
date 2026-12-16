export {};

const input = process.argv.slice(2).join(" ");

if (!input) {
  console.error('Uso: bun run hash:password "sua-senha-aqui"');
  process.exit(1);
}

const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
const hex = Array.from(new Uint8Array(digest))
  .map((b) => b.toString(16).padStart(2, "0"))
  .join("");

console.log(hex);
