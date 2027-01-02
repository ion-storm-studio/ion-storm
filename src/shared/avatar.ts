export function avatarChange(body: Record<string, unknown>) {
  if (body.action !== 'profile' || body.avatar === undefined) return;
  if (body.avatar === '') return {key: undefined, data: undefined};
  const data = body.avatar;
  if (typeof data !== 'string' || data.length > 16000 || !/^data:image\/jpeg;base64,\/9j\/[a-zA-Z0-9+/]+={0,2}$/.test(data)
    || !atob(data.split(',')[1]).endsWith('\xff\xd9')) throw Error('头像格式错误或图片过大');
  return {key: crypto.randomUUID(), data};
}
