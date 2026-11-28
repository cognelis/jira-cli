export class CliError extends Error {
  constructor(
    public code: string,
    message: string,
    public exitCode = 2,
    public hint?: string,
    public status?: number,
    public reason?: 'dns' | 'timeout' | 'tls' | 'connection' | 'network',
  ) { super(message); }
}

// Only inspect allowlisted codes. Native exception messages can contain URLs,
// proxy credentials or request headers, and must never reach diagnostics.
export function networkError(error: unknown): CliError {
  const pending: unknown[] = [error];
  const visited = new Set<unknown>();
  let reason: NonNullable<CliError['reason']> = 'network';
  for (let i = 0; i < 12 && pending.length; i++) {
    const current = pending.shift();
    if (!current || typeof current !== 'object' || visited.has(current)) continue;
    visited.add(current);
    const e = current as { code?: unknown; name?: unknown; cause?: unknown; errors?: unknown };
    if (['ENOTFOUND', 'EAI_AGAIN'].includes(String(e.code))) reason = 'dns';
    else if (['TimeoutError', 'AbortError'].includes(String(e.name)) || ['ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT'].includes(String(e.code))) reason = 'timeout';
    else if (['CERT_HAS_EXPIRED', 'CERT_NOT_YET_VALID', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'ERR_TLS_CERT_ALTNAME_INVALID'].includes(String(e.code))) reason = 'tls';
    else if (['ECONNREFUSED', 'ECONNRESET', 'EHOSTUNREACH', 'ENETUNREACH'].includes(String(e.code))) reason = 'connection';
    if (reason !== 'network') break;
    if (e.cause !== undefined) pending.push(e.cause);
    if (Array.isArray(e.errors)) pending.push(...e.errors.slice(0, 8));
  }
  const diagnosis = {
    dns: ['Jira hostname could not be resolved.', 'Check the Jira base URL, DNS and VPN connectivity in this execution environment.'],
    timeout: ['Jira request timed out.', 'Check server responsiveness, VPN/proxy connectivity and --timeout.'],
    tls: ['Jira TLS certificate verification failed.', 'Check certificate validity and trust; use NODE_EXTRA_CA_CERTS for an approved enterprise CA.'],
    connection: ['Could not establish or maintain the Jira connection.', 'Check the server address/port, VPN, proxy and firewall.'],
    network: ['Jira request failed or timed out.', 'Check DNS, VPN/proxy, TLS trust and --timeout. No TLS verification bypass is provided.'],
  }[reason];
  return new CliError('NETWORK_ERROR', diagnosis[0], 4, diagnosis[1], undefined, reason);
}

export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new CliError('INVALID_RESPONSE', 'Expected a JSON object.', 5);
  }
  return value as Record<string, unknown>;
}

export function items(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new CliError('INVALID_RESPONSE', 'Expected a JSON array.', 5);
  return value;
}

export function integer(value: string, name: string, min: number, max: number): number {
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < min || Number(value) > max) {
    throw new CliError('INVALID_ARGUMENT', `${name} must be an integer from ${min} to ${max}.`);
  }
  return Number(value);
}

export function clean(value: string): string {
  return value.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '');
}
