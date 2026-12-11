import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  update: vi.fn(),
  decrypt: vi.fn(),
  encrypt: vi.fn(),
  updateResult: { data: { broker: "maxime" }, error: null } as { data: { broker: string } | null; error: unknown },
  builder: null as null | { eq: ReturnType<typeof vi.fn> },
}));

vi.mock("../supabase/server", () => ({
  getSupabaseAdmin: () => ({
    from: () => ({
      update: (values: unknown) => {
        state.update(values);
        const builder = {
          eq: vi.fn(() => builder),
          select: vi.fn(() => builder),
          maybeSingle: vi.fn(async () => state.updateResult),
        };
        state.builder = builder;
        return builder;
      },
    }),
  }),
}));
vi.mock("../google-calendar/config", () => ({
  getGoogleOAuthConfig: () => ({ clientId: "client", clientSecret: "secret", stateSecret: "state" }),
}));
vi.mock("../google-calendar/token-crypto", () => ({
  decryptGoogleToken: state.decrypt,
  encryptGoogleToken: state.encrypt,
}));

import {
  GoogleConnectionChangedError,
  googleAuthenticatedRequest,
  refreshGoogleAccessToken,
  type GoogleConnectionRow,
} from "./connection";

const connection: GoogleConnectionRow = {
  broker: "maxime",
  google_account_email: "maxime@example.com",
  calendar_id: "primary",
  encrypted_access_token: "access-encrypted",
  encrypted_refresh_token: "refresh-encrypted",
  access_token_expires_at: "2099-01-01T00:00:00.000Z",
  scopes: [],
};

describe("requêtes Google authentifiées", () => {
  it("reports only the whitelisted OAuth reason, never the raw Google payload", async () => {
    state.decrypt.mockResolvedValue("mock-refresh");
    for (const reason of ["invalid_grant", "invalid_client", "secret-in-error"]) {
      vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ error: reason, error_description: "sensitive-description" }, { status: 400 }));
      const failure = await refreshGoogleAccessToken(connection).catch(error => error as Error);
      expect(failure).toBeInstanceOf(Error);
      expect((failure as Error).message).toContain(reason === "secret-in-error" ? "unknown_error" : reason);
      expect((failure as Error).message).not.toContain("sensitive-description");
      expect((failure as Error).message).not.toContain("secret-in-error");
    }
    expect(state.update).not.toHaveBeenCalled();
  });
  beforeEach(() => {
    vi.restoreAllMocks();
    state.decrypt.mockReset().mockImplementation(async (value: string) => value === "refresh-encrypted" ? "refresh-token" : "access-token");
    state.encrypt.mockReset().mockResolvedValue("new-access-encrypted");
    state.update.mockReset();
    state.updateResult = { data: { broker: "maxime" }, error: null };
    state.builder = null;
  });

  it("renouvelle un accès expiré avant la lecture des identités Gmail", async () => {
    const url = "https://gmail.googleapis.com/gmail/v1/users/me/settings/sendAs";
    const requests = vi.spyOn(globalThis,"fetch").mockRejectedValue(Error("unexpected request"))
      .mockResolvedValueOnce(Response.json({access_token:"fresh",expires_in:3600}))
      .mockResolvedValueOnce(Response.json({sendAs:[]}));
    await googleAuthenticatedRequest({...connection,access_token_expires_at:"2000-01-01"},url,{method:"GET"});
    expect(requests.mock.calls.map(([target])=>target)).toEqual(["https://oauth2.googleapis.com/token",url]);
    expect(requests.mock.calls[1][1]).toMatchObject({method:"GET",headers:{Authorization:"Bearer fresh"}});
    vi.restoreAllMocks();
  });

  it("rafraîchit le jeton et réessaie exactement une fois après un 401", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ access_token: "new-access-token", expires_in: 3600 }))
      .mockResolvedValueOnce(Response.json({ id: "sent" }));

    const response = await googleAuthenticatedRequest(connection, "https://gmail.googleapis.com/gmail/v1/users/me/messages/send", { method: "POST" });
    expect(response.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[1][0]).toBe("https://oauth2.googleapis.com/token");
    expect((fetchMock.mock.calls[2][1]?.headers as Record<string, string>).Authorization).toBe("Bearer new-access-token");
    expect(state.builder?.eq).toHaveBeenCalledWith("google_account_email", "maxime@example.com");
    expect(state.builder?.eq).toHaveBeenCalledWith("encrypted_refresh_token", "refresh-encrypted");
  });

  it("refuse d’écraser une connexion remplacée pendant un renouvellement", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({
      access_token: "new-access-token",
      expires_in: 3600,
    }));
    state.updateResult = { data: null, error: null };

    await expect(refreshGoogleAccessToken(connection)).rejects.toBeInstanceOf(GoogleConnectionChangedError);
    expect(state.builder?.eq).toHaveBeenCalledWith("broker", "maxime");
    expect(state.builder?.eq).toHaveBeenCalledWith("google_account_email", "maxime@example.com");
    expect(state.builder?.eq).toHaveBeenCalledWith("encrypted_refresh_token", "refresh-encrypted");
  });
});
