import { createAccountsClient } from "@workspace/accounts/client/vanilla";
import type { AuthClientLike, AuthFailure } from "./auth-types";

/** better-auth's error, as its client returns it (`null` on success). */
interface ClientError {
  status: number;
  code?: string | undefined;
  message?: string | undefined;
}

function failure(error: ClientError | null | undefined): AuthFailure | null {
  if (!error) return null;
  return { status: error.status, code: error.code, message: error.message };
}

/** The shared account system's better-auth client, adapted to what the app uses. */
export function createAuthClient(): AuthClientLike {
  const client = createAccountsClient();
  return {
    async getSession() {
      const { data, error } = await client.getSession();
      const user = data?.user;
      return {
        user: user
          ? { id: user.id, email: user.email, name: user.name, emailVerified: user.emailVerified }
          : null,
        error: failure(error),
      };
    },
    async sendSignInEmail(email, headers) {
      const { error } = await client.signIn.magicLink({
        email,
        ...(headers ? { fetchOptions: { headers } } : {}),
      });
      return failure(error);
    },
    async signInWithCode(email, code) {
      const { error } = await client.signIn.emailOtp({ email, otp: code });
      return failure(error);
    },
    async signOut() {
      const { error } = await client.signOut();
      return failure(error);
    },
    async updateName(name) {
      const { error } = await client.updateUser({ name });
      return failure(error);
    },
  };
}
