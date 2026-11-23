// 메모리 저장소 — 데모 · 테스트용(껐다 켜면 사라진다). 실제 서버는 같은 7개 함수를 DB로 구현한다(README).
export function createMemoryStore(initialSettings = null) {
  let settings = initialSettings;
  const subs = new Map();
  const sent = new Map();
  return {
    async getSettings() {
      return settings;
    },
    async putSettings(next) {
      settings = next;
    },
    async putSubscription(sub) {
      subs.set(sub.id, sub);
    },
    async deleteSubscription(id) {
      subs.delete(id);
    },
    async listSubscriptions() {
      return [...subs.values()];
    },
    async markSent(key, record) {
      if (sent.has(key)) return false;
      sent.set(key, record);
      return true;
    },
    async updateSent(key, patch) {
      if (sent.has(key)) sent.set(key, { ...sent.get(key), ...patch });
    },
    async listSent(limit = 20) {
      return [...sent.values()].sort((a, b) => (a.sentAt < b.sentAt ? 1 : -1)).slice(0, limit);
    },
  };
}
