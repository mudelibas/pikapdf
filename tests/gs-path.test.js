const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { gsExecutablePath, gsBaseDir } = require('../src/main/gs-path');

test('mac arm64', () => assert.equal(gsExecutablePath({ platform: 'darwin', arch: 'arm64', baseDir: '/r/gs' }), path.join('/r/gs', 'darwin-arm64', 'gs')));
test('mac x64', () => assert.equal(gsExecutablePath({ platform: 'darwin', arch: 'x64', baseDir: '/r/gs' }), path.join('/r/gs', 'darwin-x64', 'gs')));
test('win x64', () => assert.equal(gsExecutablePath({ platform: 'win32', arch: 'x64', baseDir: 'C:\\gs' }), path.join('C:\\gs', 'win32-x64', 'gswin64c.exe')));
test('unsupported platform throws', () => assert.throws(() => gsExecutablePath({ platform: 'linux', arch: 'x64', baseDir: '/x' }), /Unsupported/));
test('packaged base dir', () => assert.equal(gsBaseDir({ isPackaged: true, resourcesPath: '/App/Resources', appRoot: '/src' }), path.join('/App/Resources', 'ghostscript')));
test('dev base dir', () => assert.equal(gsBaseDir({ isPackaged: false, resourcesPath: '', appRoot: '/proj' }), path.join('/proj', 'ghostscript')));
