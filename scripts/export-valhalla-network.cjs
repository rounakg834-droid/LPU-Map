const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const NETWORK_PATH = path.join(__dirname, '../src/data/campusRoadNetwork.json');
const DEFAULT_OUTPUT = path.join(__dirname, '../build/valhalla/campus-network.osm');

function escapeXml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function stableNegativeId(prefix, value) {
  const digest = crypto.createHash('sha256').update(`${prefix}:${value}`).digest('hex');
  return `-${BigInt(`0x${digest.slice(0, 15)}`).toString()}`;
}

function distanceMeters(first, second) {
  const radius = 6371000;
  const lat1 = first.lat * Math.PI / 180;
  const lat2 = second.lat * Math.PI / 180;
  const deltaLat = (second.lat - first.lat) * Math.PI / 180;
  const deltaLng = (second.lng - first.lng) * Math.PI / 180;
  const a = Math.sin(deltaLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLng / 2) ** 2;
  return radius * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function highwayForCategory(category) {
  switch (category) {
    case 'main_road': return 'tertiary';
    case 'internal_vehicle': return 'unclassified';
    case 'service':
    case 'hostel_access': return 'service';
    case 'pedestrian_walkway': return 'pedestrian';
    case 'footpath': return 'footway';
    case 'cycle_lane': return 'cycleway';
    default: throw new Error(`Unknown road category: ${category}`);
  }
}

function surfaceForSegment(surface) {
  switch (surface) {
    case 'asphalt':
    case 'paved_asphalt': return 'asphalt';
    case 'paver_blocks': return 'paving_stones';
    case 'concrete': return 'concrete';
    case 'gravel': return 'gravel';
    case 'unpaved': return 'unpaved';
    default: throw new Error(`Unknown road surface: ${surface}`);
  }
}

function validateNetwork(network) {
  if (!network || !network.summary || !network.nodes || !Array.isArray(network.segments)) {
    throw new Error('Campus network is missing its summary, nodes, or segments.');
  }
  if (network.segments.length !== network.summary.totalSegments) {
    throw new Error(`Segment count mismatch: summary says ${network.summary.totalSegments}, data contains ${network.segments.length}.`);
  }
  if (Object.keys(network.nodes).length !== network.summary.totalNodes) {
    throw new Error(`Node count mismatch: summary says ${network.summary.totalNodes}, data contains ${Object.keys(network.nodes).length}.`);
  }

  const nodeComponents = new Map();
  for (const segment of network.segments) {
    const from = network.nodes[segment.fromNode];
    const to = network.nodes[segment.toNode];
    if (!from || !to) throw new Error(`Segment ${segment.id} references a missing endpoint node.`);
    if (!Array.isArray(segment.geometry) || segment.geometry.length < 2) {
      throw new Error(`Segment ${segment.id} has fewer than two geometry points.`);
    }
    if (distanceMeters(segment.geometry[0], from.coords) > 2 || distanceMeters(segment.geometry[segment.geometry.length - 1], to.coords) > 2) {
      throw new Error(`Segment ${segment.id} geometry endpoints do not match graph nodes within 2m; export stopped without snapping.`);
    }
    if (!Array.isArray(segment.allowedModes)) throw new Error(`Segment ${segment.id} has no allowedModes list.`);

    for (const nodeId of [segment.fromNode, segment.toNode]) {
      const currentComponent = nodeComponents.get(nodeId);
      if (currentComponent !== undefined && currentComponent !== segment.componentId) {
        throw new Error(`Node ${nodeId} is assigned to multiple stored components; refusing to merge them.`);
      }
      nodeComponents.set(nodeId, segment.componentId);
    }
  }
}

function createOsmDocument(network) {
  validateNetwork(network);

  const nodeIds = new Map();
  const wayIds = new Map();
  const usedNodeIds = new Set();
  const usedWayIds = new Set();
  const allocate = (prefix, value, used) => {
    let id = stableNegativeId(prefix, value);
    while (used.has(id)) id = (BigInt(id) - 1n).toString();
    used.add(id);
    return id;
  };

  const nodeElements = [];
  const wayElements = [];
  const compareIds = (first, second) => {
    const firstId = first.match(/<(?:node|way) id="(-?\d+)"/)[1];
    const secondId = second.match(/<(?:node|way) id="(-?\d+)"/)[1];
    const a = BigInt(firstId);
    const b = BigInt(secondId);
    return a < b ? -1 : a > b ? 1 : 0;
  };

  for (const node of Object.values(network.nodes).sort((a, b) => a.id.localeCompare(b.id))) {
    const id = allocate('campus-node', node.id, usedNodeIds);
    nodeIds.set(node.id, id);
    nodeElements.push([
      `  <node id="${id}" lat="${node.coords.lat}" lon="${node.coords.lng}" version="1">`,
      `    <tag k="name" v="${escapeXml(node.name)}"/>`,
      `    <tag k="campus:source_node_id" v="${escapeXml(node.id)}"/>`,
      `    <tag k="campus:component_id" v="${node.componentId}"/>`,
      '  </node>',
    ].join('\n'));
  }

  for (let segmentIndex = 0; segmentIndex < network.segments.length; segmentIndex++) {
    const segment = network.segments[segmentIndex];
    const wayId = allocate('campus-way', segment.id, usedWayIds);
    wayIds.set(segment.id, wayId);
    const refs = [nodeIds.get(segment.fromNode)];

    for (let pointIndex = 1; pointIndex < segment.geometry.length - 1; pointIndex++) {
      const point = segment.geometry[pointIndex];
      const nodeId = allocate('campus-shape', `${segment.id}:${pointIndex}`, usedNodeIds);
      nodeElements.push(`  <node id="${nodeId}" lat="${point.lat}" lon="${point.lng}" version="1"/>`);
      refs.push(nodeId);
    }
    refs.push(nodeIds.get(segment.toNode));

    const wayLines = [`  <way id="${wayId}" version="1">`];
    for (const ref of refs) wayLines.push(`    <nd ref="${ref}"/>`);
    wayLines.push(`    <tag k="highway" v="${highwayForCategory(segment.category)}"/>`);
    wayLines.push(`    <tag k="name" v="${escapeXml(segment.name)}"/>`);
    wayLines.push(`    <tag k="surface" v="${surfaceForSegment(segment.surface)}"/>`);
    wayLines.push(`    <tag k="foot" v="${segment.allowedModes.includes('walking') ? 'yes' : 'no'}"/>`);
    wayLines.push(`    <tag k="bicycle" v="${segment.allowedModes.includes('bike') ? 'yes' : 'no'}"/>`);
    wayLines.push(`    <tag k="motor_vehicle" v="${segment.allowedModes.includes('car') ? 'yes' : 'no'}"/>`);
    if (segment.wheelchairStatus === 'verified_accessible') wayLines.push('    <tag k="wheelchair" v="yes"/>');
    if (segment.wheelchairStatus === 'inaccessible') wayLines.push('    <tag k="wheelchair" v="no"/>');
    wayLines.push(`    <tag k="campus:wheelchair_status" v="${segment.wheelchairStatus}"/>`);
    wayLines.push(`    <tag k="oneway" v="${segment.isOneWay ? 'yes' : 'no'}"/>`);
    if (segment.allowedModes.includes('walking')) wayLines.push('    <tag k="oneway:foot" v="no"/>');
    if (segment.allowedModes.includes('bike')) wayLines.push('    <tag k="oneway:bicycle" v="no"/>');
    wayLines.push(`    <tag k="campus:segment_id" v="${escapeXml(segment.id)}"/>`);
    wayLines.push(`    <tag k="campus:source_way_id" v="${escapeXml(segment.wayId)}"/>`);
    wayLines.push(`    <tag k="campus:component_id" v="${segment.componentId}"/>`);
    wayLines.push(`    <tag k="campus:verified" v="${segment.isVerified ? 'yes' : 'no'}"/>`);
    if (segment.verificationSource) wayLines.push(`    <tag k="campus:verification_source" v="${escapeXml(segment.verificationSource)}"/>`);
    wayLines.push('  </way>');
    wayElements.push(wayLines.join('\n'));
  }

  nodeElements.sort(compareIds);
  wayElements.sort(compareIds);
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<osm version="0.6" generator="LPU Smart Campus Navigator">',
    ...nodeElements,
    ...wayElements,
    '</osm>',
  ];

  return {
    xml: `${lines.join('\n')}\n`,
    stats: {
      nodes: usedNodeIds.size,
      ways: wayIds.size,
      segments: network.segments.length,
      disconnectedComponentIds: [...new Set(network.segments.map((segment) => segment.componentId))].filter((id) => id !== 1).sort((a, b) => a - b),
      mainComponentSize: network.segments.filter((segment) => segment.componentId === 1).length,
    },
  };
}

function exportCampusNetwork(outputPath = DEFAULT_OUTPUT, networkPath = NETWORK_PATH) {
  const network = JSON.parse(fs.readFileSync(networkPath, 'utf8'));
  const result = createOsmDocument(network);
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, result.xml, 'utf8');
  return { outputPath, stats: result.stats };
}

if (require.main === module) {
  try {
    const outputPath = process.argv[2] ? path.resolve(process.argv[2]) : DEFAULT_OUTPUT;
    const result = exportCampusNetwork(outputPath);
    console.log(`Exported campus OSM network to ${result.outputPath}`);
    console.log(`Segments: ${result.stats.segments}; main component: ${result.stats.mainComponentSize}; disconnected component IDs: ${result.stats.disconnectedComponentIds.join(', ')}`);
  } catch (error) {
    console.error(`Campus OSM export failed: ${error.message}`);
    process.exitCode = 1;
  }
}

module.exports = { createOsmDocument, exportCampusNetwork, validateNetwork };