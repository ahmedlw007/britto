// Vercel serverless function: admin-only account actions (reset password, remove account).
// Needs the environment variable FIREBASE_SERVICE_ACCOUNT (the full service account JSON) set in Vercel.
const admin = require("firebase-admin");

function fb() {
  if (!admin.apps.length) {
    const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
    if (!raw) throw new Error("FIREBASE_SERVICE_ACCOUNT is not set in Vercel.");
    admin.initializeApp({ credential: admin.credential.cert(JSON.parse(raw)) });
  }
  return admin;
}

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  try {
    const app = fb();
    const token = (req.headers.authorization || "").replace(/^Bearer /, "");
    if (!token) return res.status(401).json({ error: "Not signed in" });
    const caller = await app.auth().verifyIdToken(token);
    const me = await app.firestore().doc("users/" + caller.uid).get();
    if (!me.exists || me.data().role !== "admin") return res.status(403).json({ error: "Admins only" });

    const { action, uid, password } = req.body || {};
    if (!uid || typeof uid !== "string") return res.status(400).json({ error: "Missing account" });
    if (uid === caller.uid) return res.status(400).json({ error: "You cannot do this to your own account" });

    if (action === "resetPassword") {
      if (!password || String(password).length < 8) return res.status(400).json({ error: "Password too short" });
      await app.auth().updateUser(uid, { password: String(password) });
      return res.status(200).json({ ok: true });
    }
    if (action === "deleteUser") {
      await app.firestore().doc("users/" + uid).delete();
      await app.auth().deleteUser(uid).catch(() => {});
      return res.status(200).json({ ok: true });
    }
    return res.status(400).json({ error: "Unknown action" });
  } catch (e) {
    return res.status(500).json({ error: e.message || "Server error" });
  }
};
