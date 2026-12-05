const { spawnSync } = require('child_process');
const path = require('path');
const PREPARE_SCRIPT = path.join(__dirname, 'prepare-valhalla-data.cjs');

function run(command, args) {
  const result = spawnSync(command, args, { stdio: 'inherit' });
  if (result.error) throw new Error(`Could not run ${command}: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`${command} exited with status ${result.status}.`);
}

function main() {
  run(process.execPath, [PREPARE_SCRIPT]);
  run('docker', ['compose', 'up', '-d', 'valhalla']);
  console.log('Valhalla is starting from the prepared OSM PBF. Check readiness with: docker compose ps');
}

try {
  main();
} catch (error) {
  console.error(`Valhalla tile build failed: ${error.message}`);
  process.exitCode = 1;
}