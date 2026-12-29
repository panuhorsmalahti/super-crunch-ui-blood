#!/usr/bin/env node
import { watch } from 'node:fs';
import { resolve } from 'node:path';
import { build } from './build.mjs';
import { serve } from './serve.mjs';

const usage = `Usage:
  super-crunch-ui build <app>...           optimized, prerendered build in <app>/dist
      --single-file                 one index.html that also opens from disk
      --offline                     add a service worker, for use without a network
  super-crunch-ui dev <app> [--port 8080]  serve with live reload and DOM verification

An app is a directory with a package.blood and an index.html.`;

const args = process.argv.slice(2);
const command = args.shift();
let port = 8080;
const portFlag = args.indexOf('--port');
if (portFlag >= 0) port = Number(args.splice(portFlag, 2)[1]);

const flag = (name) => {
  const i = args.indexOf(name);
  if (i >= 0) args.splice(i, 1);
  return i >= 0;
};
const singleFile = flag('--single-file');
const offline = flag('--offline');

if (command === 'build' && args.length) {
  for (const app of args) await build(app, { singleFile, offline });
  if (!singleFile) console.log('These need a web server. To open index.html from disk, build with --single-file.');
} else if (command === 'dev' && args.length === 1) {
  await dev(args[0]);
} else {
  console.error(usage);
  process.exit(1);
}

async function dev(app) {
  // Not in dist, which may hold a build that opens from disk.
  const out = resolve(app, 'dist-dev');
  const options = { dev: true, out };
  await build(app, options);
  const server = await serve(out, { port, liveReload: true });
  console.log(`\n  ${server.url}\n`);

  let timer;
  let running = false;
  let again = false;
  const rebuild = async () => {
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      await build(app, options);
      server.reload();
    } catch (error) {
      console.error(error.message);
    }
    running = false;
    if (again) {
      again = false;
      rebuild();
    }
  };
  watch(resolve(app), { recursive: true }, (_, file) => {
    if (!file || /^(dist|target|node_modules)\b/.test(file)) return;
    clearTimeout(timer);
    timer = setTimeout(rebuild, 50);
  });
}
