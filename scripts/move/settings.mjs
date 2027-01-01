function isSecret(key) {
  if (key.startsWith("sb_secret_")) return true;
  try {
    return JSON.parse(Buffer.from(key.split(".")[1], "base64url").toString()).role === "service_role";
  } catch {
    return false;
  }
}

/**
 * Reads the addresses and keys of both projects. Throws in plain words, never with a value in them.
 * The regions are checked, so the two projects cannot be swapped: the copy empties the new one first.
 */
export function readSettings(env) {
  const problems = [];
  const read = (side, region) => {
    const get = (name) => {
      const value = env[`${side}_${name}`]?.trim() ?? "";
      if (!value) problems.push(`${side}_${name} is missing.`);
      return value;
    };
    // Supabase shows this address with /rest/v1/ behind it.
    const url = get("SUPABASE_URL").replace(/(\/rest\/v1)?\/?$/, "");
    const key = get("SERVICE_ROLE_KEY");
    if (key && !isSecret(key)) problems.push(`${side}_SERVICE_ROLE_KEY is not the secret key. It starts with sb_secret_, or is the long one called service_role.`);
    const address = get("DATABASE_URL");
    const password = get("DATABASE_PASSWORD");
    const ref = /^https:\/\/([a-z0-9]{20})\.supabase\.co$/.exec(url)?.[1];
    if (url && !ref) problems.push(`${side}_SUPABASE_URL should look like https://your-project-ref.supabase.co`);
    // The password in the address is not used, so it may still say [YOUR-PASSWORD].
    const parts = /^postgres(?:ql)?:\/\/(postgres\.([a-z0-9]{20}))(?::.*)?@(aws-\d+-([a-z]+-[a-z]+-\d)\.pooler\.supabase\.com):5432\/postgres(?:\?.*)?$/.exec(address);
    if (address && !parts) problems.push(`${side}_DATABASE_URL is not the Session pooler address (port 5432) from Connect in Supabase.`);
    if (parts && ref && parts[2] !== ref) problems.push(`${side}_SUPABASE_URL and ${side}_DATABASE_URL are of different projects.`);
    if (parts && parts[4] !== region) problems.push(`${side}_DATABASE_URL is in ${parts[4]}, but the ${side.toLowerCase()} project must be in ${region}.`);
    return { url, key, ref, database: parts && { user: parts[1], host: parts[3], port: 5432, database: "postgres", password } };
  };
  const settings = { old: read("OLD", "eu-west-1"), new: read("NEW", "ap-southeast-1") };
  if (settings.old.key && settings.old.key === settings.new.key) problems.push("OLD_SERVICE_ROLE_KEY and NEW_SERVICE_ROLE_KEY are the same.");
  if (problems.length > 0) throw new Error(problems.join("\n"));
  return settings;
}
