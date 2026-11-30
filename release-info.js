"use strict";

const REPOSITORY = "mercutov/NormalSplit";
const API_URL = `https://api.github.com/repos/${REPOSITORY}/releases/latest`;
const RELEASES_URL = `https://github.com/${REPOSITORY}/releases/latest`;

function parseVersion(value) {
  const match = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(String(value));
  if (!match) throw new Error("Некорректная версия релиза");
  return match.slice(1).map(Number);
}

function compareVersions(a, b) {
  const left = parseVersion(a);
  const right = parseVersion(b);
  for (let i = 0; i < 3; i += 1) {
    if (left[i] !== right[i]) return left[i] > right[i] ? 1 : -1;
  }
  return 0;
}

function readRelease(release, installedVersion) {
  if (!release || release.draft || release.prerelease) throw new Error("Нет стабильного релиза");
  const version = parseVersion(release.tag_name).join(".");
  const name = `normal-split-v${version}-windows.zip`;
  const asset = (release.assets || []).find((item) => item.name === name);
  const expected = `https://github.com/${REPOSITORY}/releases/download/v${version}/${name}`;
  if (!asset || asset.browser_download_url !== expected) throw new Error("В релизе нет установочного архива Windows");
  return { version, newer: compareVersions(version, installedVersion) > 0, url: expected };
}

module.exports = { REPOSITORY, API_URL, RELEASES_URL, parseVersion, compareVersions, readRelease };
