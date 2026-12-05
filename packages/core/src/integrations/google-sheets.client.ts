export const SHEET_HEADER_ROW = [
  'Phone Number',
  'Name',
  'City',
  'Interest',
  'Budget',
  'Quantity',
  'Preferred Time',
  'Status',
  'Score',
  'Summary',
  'Next Follow-Up',
  'Last Updated',
] as const;

export interface SheetLeadRowInput {
  id: string;
  phoneNumber: string;
  name: string | null;
  city: string | null;
  interest: string | null;
  budget: string | null;
  quantity: string | null;
  preferredTime: string | null;
  status: string;
  score: string;
  summary: string | null;
  nextFollowUpAt: Date | null;
  updatedAt: Date;
}

export function buildGoogleOAuthConsentUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
}): string {
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.searchParams.set('client_id', params.clientId);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('access_type', 'offline');
  url.searchParams.set('prompt', 'consent');
  url.searchParams.set(
    'scope',
    'https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/userinfo.email',
  );
  url.searchParams.set('state', params.state);
  return url.toString();
}

export async function exchangeGoogleAuthCode(params: {
  code: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}): Promise<{ refreshToken: string; accessToken: string; email: string | null }> {
  const body = new URLSearchParams({
    code: params.code,
    client_id: params.clientId,
    client_secret: params.clientSecret,
    redirect_uri: params.redirectUri,
    grant_type: 'authorization_code',
  });

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    signal: AbortSignal.timeout(15_000),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });

  const tokenJson = (await tokenRes.json()) as {
    access_token?: string;
    refresh_token?: string;
    error_description?: string;
    error?: string;
  };
  if (!tokenRes.ok || !tokenJson.access_token || !tokenJson.refresh_token) {
    throw new Error(
      `Google OAuth exchange failed: ${tokenJson.error_description ?? tokenJson.error ?? 'Missing refresh token'}`,
    );
  }

  let email: string | null = null;
  try {
    const userRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
      signal: AbortSignal.timeout(10_000),
      headers: { Authorization: `Bearer ${tokenJson.access_token}` },
    });
    if (userRes.ok) {
      const userJson = (await userRes.json()) as { email?: string };
      email = userJson.email ?? null;
    }
  } catch {
    // Email lookup is informational only
  }

  return {
    refreshToken: tokenJson.refresh_token,
    accessToken: tokenJson.access_token,
    email,
  };
}

export async function refreshGoogleAccessToken(params: {
  refreshToken: string;
  clientId: string;
  clientSecret: string;
}): Promise<string> {
  const body = new URLSearchParams({
    refresh_token: params.refreshToken,
    client_id: params.clientId,
    client_secret: params.clientSecret,
    grant_type: 'refresh_token',
  });

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    signal: AbortSignal.timeout(15_000),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });

  const json = (await res.json()) as {
    access_token?: string;
    error_description?: string;
    error?: string;
  };
  if (!res.ok || !json.access_token) {
    throw new Error(
      `Google access token refresh failed: ${json.error_description ?? json.error ?? 'Unknown error'}`,
    );
  }
  return json.access_token;
}

function serializeLeadRow(lead: SheetLeadRowInput): string[] {
  return [
    lead.phoneNumber,
    lead.name ?? '',
    lead.city ?? '',
    lead.interest ?? '',
    lead.budget ?? '',
    lead.quantity ?? '',
    lead.preferredTime ?? '',
    lead.status,
    lead.score,
    lead.summary ?? '',
    lead.nextFollowUpAt ? lead.nextFollowUpAt.toISOString().slice(0, 10) : '',
    lead.updatedAt.toISOString(),
  ];
}

export async function upsertLeadsToGoogleSheet(params: {
  accessToken: string;
  spreadsheetId: string;
  sheetTabName: string;
  leads: SheetLeadRowInput[];
}): Promise<Map<string, number>> {
  const encodedTab = encodeURIComponent(params.sheetTabName);
  const baseUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(params.spreadsheetId)}`;
  const authHeaders = {
    Authorization: `Bearer ${params.accessToken}`,
    'Content-Type': 'application/json',
  };

  // 1. Read existing column A values to check header & existing phone row indices
  const colRange = encodeURIComponent(`'${params.sheetTabName}'!A1:A5000`);
  const readRes = await fetch(`${baseUrl}/values/${colRange}`, {
    signal: AbortSignal.timeout(15_000),
    headers: authHeaders,
  });

  if (!readRes.ok) {
    const errText = await readRes.text();
    throw new Error(`Google Sheets read failed (${readRes.status}): ${errText.slice(0, 200)}`);
  }

  const readJson = (await readRes.json()) as { values?: string[][] };
  const rows = readJson.values ?? [];

  if (rows.length === 0 || rows[0]?.[0] !== SHEET_HEADER_ROW[0]) {
    const headerRange = encodeURIComponent(`'${params.sheetTabName}'!A1:L1`);
    await fetch(`${baseUrl}/values/${headerRange}?valueInputOption=USER_ENTERED`, {
      method: 'PUT',
      signal: AbortSignal.timeout(15_000),
      headers: authHeaders,
      body: JSON.stringify({ values: [Array.from(SHEET_HEADER_ROW)] }),
    });
  }

  const phoneToRow = new Map<string, number>();
  for (let i = 1; i < rows.length; i++) {
    const phone = rows[i]?.[0]?.trim();
    if (phone) phoneToRow.set(phone, i + 1);
  }

  const syncedRowNumbers = new Map<string, number>();
  const toUpdate: Array<{ range: string; values: string[][]; leadId: string; rowNum: number }> = [];
  const toAppend: Array<{ lead: SheetLeadRowInput; values: string[] }> = [];

  for (const lead of params.leads) {
    const existingRow = phoneToRow.get(lead.phoneNumber);
    const values = serializeLeadRow(lead);
    if (existingRow) {
      toUpdate.push({
        range: `'${params.sheetTabName}'!A${existingRow}:L${existingRow}`,
        values: [values],
        leadId: lead.id,
        rowNum: existingRow,
      });
    } else {
      toAppend.push({ lead, values });
    }
  }

  if (toUpdate.length > 0) {
    const batchRes = await fetch(`${baseUrl}/values:batchUpdate`, {
      method: 'POST',
      signal: AbortSignal.timeout(20_000),
      headers: authHeaders,
      body: JSON.stringify({
        valueInputOption: 'USER_ENTERED',
        data: toUpdate.map((u) => ({ range: u.range, values: u.values })),
      }),
    });
    if (!batchRes.ok) {
      const errText = await batchRes.text();
      throw new Error(`Google Sheets batchUpdate failed (${batchRes.status}): ${errText.slice(0, 200)}`);
    }
    for (const u of toUpdate) {
      syncedRowNumbers.set(u.leadId, u.rowNum);
    }
  }

  if (toAppend.length > 0) {
    const appendRange = encodeURIComponent(`'${params.sheetTabName}'!A1`);
    const appendRes = await fetch(
      `${baseUrl}/values/${appendRange}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
      {
        method: 'POST',
        signal: AbortSignal.timeout(20_000),
        headers: authHeaders,
        body: JSON.stringify({
          values: toAppend.map((a) => a.values),
        }),
      },
    );
    if (!appendRes.ok) {
      const errText = await appendRes.text();
      throw new Error(`Google Sheets append (${encodedTab}) failed (${appendRes.status}): ${errText.slice(0, 200)}`);
    }
    const baseRow = Math.max(rows.length + 1, 2);
    toAppend.forEach((a, idx) => {
      syncedRowNumbers.set(a.lead.id, baseRow + idx);
    });
  }

  return syncedRowNumbers;
}
