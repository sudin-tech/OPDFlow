/** Structured JSON logger. Never pass cookies, tokens, passwords, or patient data. */
function write(level, fields, message) {
  if (process.env.NODE_ENV === 'test' && process.env.LOG_TESTS !== 'true') return;
  const entry = {
    level,
    time: new Date().toISOString(),
    message,
    ...fields,
  };
  const line = JSON.stringify(entry);
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }
}

export const logger = {
  info(fields, message = 'info') {
    write('info', fields, message);
  },
  warn(fields, message = 'warn') {
    write('warn', fields, message);
  },
  error(fields, message = 'error') {
    write('error', fields, message);
  },
};
