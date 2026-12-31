// Command-line options of the render scripts: `--name=value` (split at the first '=' only, so a
// value may hold its own: `--tiers=medium+shadows=off`), `--flag` alone means '1'.

/** The script's options as { name: value }. */
export function scriptArgs(argv = process.argv.slice(2)) {
  return Object.fromEntries(
    argv.map((a) => {
      const [k, ...v] = a.replace(/^--/, '').split('=');
      return [k, v.length ? v.join('=') : '1'];
    }),
  );
}
