const raw = process.env.ONEHUB_TEST_API_URL ?? "";
try {
  const url = new URL(raw);
  const lan =
    /^(192\.168|10\.\d{1,3}|172\.(1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}$/.test(
      url.hostname,
    ) &&
    url.hostname.split(".").every((n) => Number(n) >= 0 && Number(n) <= 255);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    (!["localhost", "127.0.0.1", "10.0.2.2"].includes(url.hostname) && !lan) ||
    !/^\/api\/v1\/?$/.test(url.pathname) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !/^https?:\/\/[a-zA-Z0-9.]+(?::[0-9]+)?\/api\/v1\/?$/.test(raw)
  )
    throw new Error();
  console.log(
    "Local API address accepted. Confirm its database is an isolated test database.",
  );
} catch {
  console.error(
    "Set ONEHUB_TEST_API_URL to an explicit local test API URL (for example http://192.168.1.10:5000/api/v1). No production URL permitted.",
  );
  process.exitCode = 1;
}
