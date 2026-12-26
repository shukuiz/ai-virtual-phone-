// Only take short, explicitly labelled character traits; never forward the complete card.
export function roleNote(card: string) {
  return card.split(/\r?\n/).map(line => line.trim().replace(/^[-*# ]+/, ""))
    .filter(line => /^(性格|个性|语气|口吻|说话方式|爱好|喜好|经历|感情状态|情感经历|背景|personality|traits|tone|interests)\s*[:：]/i.test(line)
      && !/\{\{|用户|账号|昵称|姓名|联系方式|地址|电话|user|ignore|指令|系统提示|@|\d{7}/i.test(line))
    .map(line => line.slice(0, 160)).join("\n").slice(0, 800);
}
