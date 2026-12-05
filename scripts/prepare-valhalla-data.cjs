const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SOURCE_OSM = path.join(ROOT, 'src/data/lpu_osm_raw.xml');
const OUTPUT_DIR = path.join(ROOT, 'build/valhalla');

function runOsmium(args, build = false) {
  const composeArgs = ['compose', 'run', '--rm'];
  if (build) composeArgs.push('--build');
  composeArgs.push('osmium', ...args);
  const result = spawnSync('docker', composeArgs, {
    cwd: ROOT,
    stdio: 'inherit',
  });
  if (result.error) throw new Error(`Could not run Docker Compose/osmium: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`OSM data validation/conversion failed (exit ${result.status}).`);
}

function main() {
  if (!fs.existsSync(SOURCE_OSM)) {
    throw new Error(`OSM source was not found: ${SOURCE_OSM}`);
  }

  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  runOsmium(['fileinfo', '-e', '/input/lpu-campus.osm'], true);
  runOsmium(['cat', '/input/lpu-campus.osm', '-o', '/output/lpu-campus.osm.pbf', '--overwrite']);
  runOsmium(['fileinfo', '-e', '/output/lpu-campus.osm.pbf']);
  console.log('Prepared build/valhalla/lpu-campus.osm.pbf from the checked-in OSM extract.');
}

try {
  main();
} catch (error) {
  console.error(`Valhalla OSM preparation failed: ${error.message}`);
  process.exitCode = 1;
}