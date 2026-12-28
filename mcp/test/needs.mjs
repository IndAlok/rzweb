import { existsSync } from 'node:fs';

export const needs = (...names) => {
  const missing = names.find(name => !process.env[name]);
  return missing ? missing + ' is not set' : false;
};

export const missing = (...files) => {
  const absent = files.find(file => !existsSync(file));
  return absent ? absent + ' is not there' : false;
};
