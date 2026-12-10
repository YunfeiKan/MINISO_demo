import { randomUUID } from 'node:crypto';

export function createMemberService(database, pointsService) {
  function completeRegistration(member, requestId) {
    const balance = pointsService.grantRegistrationPoints(member.id, requestId);
    database.prepare(`
      UPDATE members SET registration_status = 'completed', updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND registration_status = 'pending_grant'
    `).run(member.id);
    return { memberId: member.id, phone: member.phone, balance };
  }

  function register(phone, requestId) {
    if (typeof phone !== 'string' || !/^\+?[0-9]{7,15}$/.test(phone.trim())) {
      const error = new Error('手机号格式不正确');
      error.status = 400;
      throw error;
    }
    const normalizedPhone = phone.trim();
    database.prepare('INSERT INTO members (id, phone) VALUES (?, ?) ON CONFLICT(phone) DO NOTHING')
      .run(randomUUID(), normalizedPhone);
    const member = database.prepare('SELECT id, phone FROM members WHERE phone = ?').get(normalizedPhone);
    return completeRegistration(member, requestId);
  }

  function recoverPendingRegistrations() {
    const pending = database.prepare("SELECT id, phone FROM members WHERE registration_status = 'pending_grant'").all();
    for (const member of pending) {
      try {
        completeRegistration(member, randomUUID());
      } catch (error) {
        console.error(JSON.stringify({ module: 'member', action: 'recover_registration', memberId: member.id, result: 'failed', reason: error.message, time: new Date().toISOString() }));
      }
    }
  }
  function isRegistered(memberId) {
    return Boolean(database.prepare("SELECT 1 FROM members WHERE id = ? AND registration_status = 'completed'").get(memberId));
  }
  return { register, recoverPendingRegistrations, isRegistered };
}
