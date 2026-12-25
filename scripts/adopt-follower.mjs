import { adoptFollower } from '../src/adopt-follower.mjs';
try {
  const args = process.argv.slice(2), options = {};
  const names = { '--kit': 'kitDir', '--repo': 'repoDir', '--rev': 'rev', '--base': 'base' };
  for (let i = 0; i < args.length; i += 2) {
    if (!names[args[i]] || !args[i + 1] || options[names[args[i]]]) throw new Error('expected --kit <dir> --rev <sha> --repo <dir> --base <sha>');
    options[names[args[i]]] = args[i + 1];
  }
  if (Object.keys(options).length !== 4) throw new Error('expected --kit <dir> --rev <sha> --repo <dir> --base <sha>');
  console.log(JSON.stringify(await adoptFollower(options)));
} catch (error) {
  console.error(`adopt-follower: ${error.message.split('\n')[0]}`);
  process.exitCode = 1;
}
