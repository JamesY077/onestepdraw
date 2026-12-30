/**
 * 常用多音字读音表（配音文本注音用）。
 *
 * 这里只收录日常文案里最常遇到的多音字，给弹窗提供“一点即选”的快捷项；
 * 没收录的字可以直接手写拼音。pinyin 统一使用“小写字母 + 声调数字 1–5”
 * 的规范写法，界面展示时再转成带声调符号的拼音。
 */

export interface PolyphoneReading {
  /** 小写拼音 + 声调数字，如 zhong1 / zhong4 */
  pinyin: string
  /** 例词，帮助用户判断该选哪个读音 */
  label: string
}

export const POLYPHONIC_READINGS: Record<string, PolyphoneReading[]> = {
  中: [
    { pinyin: 'zhong1', label: '中国 · 中心' },
    { pinyin: 'zhong4', label: '中奖 · 中意' },
  ],
  行: [
    { pinyin: 'xing2', label: '行走 · 行动' },
    { pinyin: 'hang2', label: '银行 · 行业' },
  ],
  重: [
    { pinyin: 'chong2', label: '重新 · 重复' },
    { pinyin: 'zhong4', label: '重要 · 重量' },
  ],
  长: [
    { pinyin: 'chang2', label: '长短 · 长城' },
    { pinyin: 'zhang3', label: '成长 · 校长' },
  ],
  乐: [
    { pinyin: 'le4', label: '快乐 · 乐观' },
    { pinyin: 'yue4', label: '音乐 · 乐器' },
  ],
  为: [
    { pinyin: 'wei2', label: '作为 · 认为' },
    { pinyin: 'wei4', label: '因为 · 为了' },
  ],
  还: [
    { pinyin: 'hai2', label: '还有 · 还是' },
    { pinyin: 'huan2', label: '归还 · 还书' },
  ],
  着: [
    { pinyin: 'zhe5', label: '看着 · 走着' },
    { pinyin: 'zhao2', label: '着火 · 着急' },
    { pinyin: 'zhuo2', label: '穿着 · 着陆' },
    { pinyin: 'zhao1', label: '着数 · 高着儿' },
  ],
  和: [
    { pinyin: 'he2', label: '和平 · 和谐' },
    { pinyin: 'he4', label: '应和 · 随声附和' },
    { pinyin: 'huo2', label: '和面 · 和泥' },
    { pinyin: 'huo4', label: '和药 · 和稀泥' },
  ],
  了: [
    { pinyin: 'le5', label: '好了 · 来了' },
    { pinyin: 'liao3', label: '了解 · 了不起' },
  ],
  地: [
    { pinyin: 'di4', label: '土地 · 地方' },
    { pinyin: 'de5', label: '慢慢地 · 认真地' },
  ],
  得: [
    { pinyin: 'de2', label: '得到 · 获得' },
    { pinyin: 'de5', label: '跑得快 · 觉得' },
    { pinyin: 'dei3', label: '得亏 · 总得' },
  ],
  的: [
    { pinyin: 'de5', label: '我的 · 好的' },
    { pinyin: 'di4', label: '目的 · 有的放矢' },
    { pinyin: 'di2', label: '的确 · 的士' },
  ],
  都: [
    { pinyin: 'dou1', label: '都是 · 好多' },
    { pinyin: 'du1', label: '首都 · 都市' },
  ],
  发: [
    { pinyin: 'fa1', label: '发现 · 发展' },
    { pinyin: 'fa4', label: '头发 · 理发' },
  ],
  分: [
    { pinyin: 'fen1', label: '分开 · 分钟' },
    { pinyin: 'fen4', label: '分数 · 过分' },
  ],
  干: [
    { pinyin: 'gan1', label: '干净 · 干燥' },
    { pinyin: 'gan4', label: '干活 · 干部' },
  ],
  好: [
    { pinyin: 'hao3', label: '好人 · 好看' },
    { pinyin: 'hao4', label: '爱好 · 好奇' },
  ],
  看: [
    { pinyin: 'kan4', label: '看见 · 观看' },
    { pinyin: 'kan1', label: '看护 · 看守' },
  ],
  空: [
    { pinyin: 'kong1', label: '天空 · 空气' },
    { pinyin: 'kong4', label: '有空 · 空白' },
  ],
  难: [
    { pinyin: 'nan2', label: '困难 · 难过' },
    { pinyin: 'nan4', label: '灾难 · 遇难' },
  ],
  便: [
    { pinyin: 'bian4', label: '方便 · 便利' },
    { pinyin: 'pian2', label: '便宜 · 大腹便便' },
  ],
  藏: [
    { pinyin: 'cang2', label: '收藏 · 隐藏' },
    { pinyin: 'zang4', label: '西藏 · 宝藏' },
  ],
  曾: [
    { pinyin: 'ceng2', label: '曾经 · 未曾' },
    { pinyin: 'zeng1', label: '曾姓 · 曾祖' },
  ],
  差: [
    { pinyin: 'cha4', label: '差不多 · 差劲' },
    { pinyin: 'cha1', label: '差别 · 差距' },
    { pinyin: 'chai1', label: '出差 · 差事' },
    { pinyin: 'ci1', label: '参差' },
  ],
  传: [
    { pinyin: 'chuan2', label: '传说 · 传播' },
    { pinyin: 'zhuan4', label: '传记 · 自传' },
  ],
  调: [
    { pinyin: 'tiao2', label: '调节 · 调整' },
    { pinyin: 'diao4', label: '调查 · 音调' },
  ],
  教: [
    { pinyin: 'jiao4', label: '教育 · 教师' },
    { pinyin: 'jiao1', label: '教书 · 教课' },
  ],
  觉: [
    { pinyin: 'jue2', label: '觉得 · 感觉' },
    { pinyin: 'jiao4', label: '睡觉 · 午觉' },
  ],
  卡: [
    { pinyin: 'ka3', label: '卡片 · 卡住' },
    { pinyin: 'qia3', label: '关卡 · 发卡' },
  ],
  落: [
    { pinyin: 'luo4', label: '落下 · 降落' },
    { pinyin: 'la4', label: '丢三落四' },
    { pinyin: 'lao4', label: '落枕 · 莲花落' },
  ],
  模: [
    { pinyin: 'mo2', label: '模型 · 模仿' },
    { pinyin: 'mu2', label: '模样 · 模具' },
  ],
  宁: [
    { pinyin: 'ning2', label: '安宁 · 宁静' },
    { pinyin: 'ning4', label: '宁可 · 宁愿' },
  ],
  强: [
    { pinyin: 'qiang2', label: '强大 · 坚强' },
    { pinyin: 'qiang3', label: '勉强 · 强迫' },
    { pinyin: 'jiang4', label: '倔强' },
  ],
  曲: [
    { pinyin: 'qu1', label: '弯曲 · 曲线' },
    { pinyin: 'qu3', label: '歌曲 · 作曲' },
  ],
  舍: [
    { pinyin: 'she3', label: '舍不得 · 舍弃' },
    { pinyin: 'she4', label: '宿舍 · 校舍' },
  ],
  数: [
    { pinyin: 'shu4', label: '数字 · 数学' },
    { pinyin: 'shu3', label: '数数 · 数不清' },
    { pinyin: 'shuo4', label: '数见不鲜' },
  ],
  说: [
    { pinyin: 'shuo1', label: '说话 · 说明' },
    { pinyin: 'shui4', label: '游说' },
  ],
  提: [
    { pinyin: 'ti2', label: '提问 · 提高' },
    { pinyin: 'di1', label: '提防 · 提溜' },
  ],
  兴: [
    { pinyin: 'xing1', label: '兴奋 · 兴旺' },
    { pinyin: 'xing4', label: '高兴 · 兴趣' },
  ],
  要: [
    { pinyin: 'yao4', label: '重要 · 需要' },
    { pinyin: 'yao1', label: '要求 · 要挟' },
  ],
  应: [
    { pinyin: 'ying1', label: '应该 · 应有' },
    { pinyin: 'ying4', label: '反应 · 应用' },
  ],
  与: [
    { pinyin: 'yu3', label: '与其 · 赠与' },
    { pinyin: 'yu4', label: '参与' },
  ],
  载: [
    { pinyin: 'zai4', label: '载重 · 装载' },
    { pinyin: 'zai3', label: '记载 · 三年五载' },
  ],
  只: [
    { pinyin: 'zhi1', label: '一只 · 只身' },
    { pinyin: 'zhi3', label: '只有 · 只是' },
  ],
  种: [
    { pinyin: 'zhong3', label: '种子 · 种类' },
    { pinyin: 'zhong4', label: '种植 · 种地' },
  ],
  转: [
    { pinyin: 'zhuan3', label: '转身 · 转弯' },
    { pinyin: 'zhuan4', label: '转动 · 转圈' },
  ],
  作: [
    { pinyin: 'zuo4', label: '工作 · 作业' },
    { pinyin: 'zuo1', label: '作坊' },
  ],
  大: [
    { pinyin: 'da4', label: '大小 · 大家' },
    { pinyin: 'dai4', label: '大夫' },
  ],
  会: [
    { pinyin: 'hui4', label: '开会 · 学会' },
    { pinyin: 'kuai4', label: '会计' },
  ],
  几: [
    { pinyin: 'ji3', label: '几个 · 几何' },
    { pinyin: 'ji1', label: '几乎 · 茶几' },
  ],
  系: [
    { pinyin: 'xi4', label: '关系 · 系统' },
    { pinyin: 'ji4', label: '系鞋带 · 系领带' },
  ],
  参: [
    { pinyin: 'can1', label: '参加 · 参考' },
    { pinyin: 'shen1', label: '人参 · 海参' },
    { pinyin: 'cen1', label: '参差' },
  ],
  校: [
    { pinyin: 'xiao4', label: '学校 · 校长' },
    { pinyin: 'jiao4', label: '校对 · 校正' },
  ],
  角: [
    { pinyin: 'jiao3', label: '角度 · 角落' },
    { pinyin: 'jue2', label: '角色 · 主角' },
  ],
  号: [
    { pinyin: 'hao4', label: '号码 · 号召' },
    { pinyin: 'hao2', label: '号叫 · 哀号' },
  ],
  称: [
    { pinyin: 'cheng1', label: '称呼 · 名称' },
    { pinyin: 'chen4', label: '对称 · 称心' },
  ],
  盛: [
    { pinyin: 'sheng4', label: '盛开 · 旺盛' },
    { pinyin: 'cheng2', label: '盛饭 · 盛汤' },
  ],
  薄: [
    { pinyin: 'bao2', label: '薄片 · 薄饼' },
    { pinyin: 'bo2', label: '薄弱 · 单薄' },
    { pinyin: 'bo4', label: '薄荷' },
  ],
  背: [
    { pinyin: 'bei4', label: '背后 · 背诵' },
    { pinyin: 'bei1', label: '背包 · 背东西' },
  ],
  奔: [
    { pinyin: 'ben1', label: '奔跑 · 奔波' },
    { pinyin: 'ben4', label: '投奔 · 奔向' },
  ],
  场: [
    { pinyin: 'chang3', label: '广场 · 场地' },
    { pinyin: 'chang2', label: '一场雨 · 打场' },
  ],
  当: [
    { pinyin: 'dang1', label: '当时 · 当然' },
    { pinyin: 'dang4', label: '上当 · 恰当' },
  ],
  倒: [
    { pinyin: 'dao3', label: '倒下 · 倒闭' },
    { pinyin: 'dao4', label: '倒水 · 倒退' },
  ],
  斗: [
    { pinyin: 'dou3', label: '斗胆 · 北斗' },
    { pinyin: 'dou4', label: '战斗 · 奋斗' },
  ],
  度: [
    { pinyin: 'du4', label: '度过 · 温度' },
    { pinyin: 'duo2', label: '揣度 · 审时度势' },
  ],
  恶: [
    { pinyin: 'e4', label: '恶劣 · 凶恶' },
    { pinyin: 'wu4', label: '厌恶 · 可恶' },
    { pinyin: 'e3', label: '恶心' },
  ],
  供: [
    { pinyin: 'gong1', label: '供应 · 提供' },
    { pinyin: 'gong4', label: '供品 · 口供' },
  ],
  更: [
    { pinyin: 'geng1', label: '更换 · 更新' },
    { pinyin: 'geng4', label: '更加 · 更好' },
  ],
  冠: [
    { pinyin: 'guan1', label: '皇冠 · 衣冠' },
    { pinyin: 'guan4', label: '冠军 · 夺冠' },
  ],
  华: [
    { pinyin: 'hua2', label: '中华 · 华丽' },
    { pinyin: 'hua4', label: '华山 · 华姓' },
  ],
  划: [
    { pinyin: 'hua2', label: '划船 · 划算' },
    { pinyin: 'hua4', label: '计划 · 划分' },
  ],
  晃: [
    { pinyin: 'huang3', label: '晃眼 · 明晃晃' },
    { pinyin: 'huang4', label: '摇晃 · 晃动' },
  ],
  混: [
    { pinyin: 'hun4', label: '混合 · 混乱' },
    { pinyin: 'hun2', label: '混水摸鱼' },
  ],
  假: [
    { pinyin: 'jia3', label: '真假 · 假如' },
    { pinyin: 'jia4', label: '放假 · 假日' },
  ],
  间: [
    { pinyin: 'jian1', label: '中间 · 时间' },
    { pinyin: 'jian4', label: '间隔 · 间断' },
  ],
  将: [
    { pinyin: 'jiang1', label: '将来 · 将军' },
    { pinyin: 'jiang4', label: '将领 · 大将' },
  ],
  降: [
    { pinyin: 'jiang4', label: '下降 · 降落' },
    { pinyin: 'xiang2', label: '投降 · 降服' },
  ],
  劲: [
    { pinyin: 'jin4', label: '干劲 · 用劲' },
    { pinyin: 'jing4', label: '强劲 · 劲敌' },
  ],
  卷: [
    { pinyin: 'juan3', label: '卷起 · 卷尺' },
    { pinyin: 'juan4', label: '试卷 · 画卷' },
  ],
  累: [
    { pinyin: 'lei4', label: '劳累 · 疲累' },
    { pinyin: 'lei3', label: '积累 · 累计' },
    { pinyin: 'lei2', label: '累赘' },
  ],
  量: [
    { pinyin: 'liang4', label: '数量 · 力量' },
    { pinyin: 'liang2', label: '测量 · 量体温' },
  ],
  论: [
    { pinyin: 'lun4', label: '讨论 · 理论' },
    { pinyin: 'lun2', label: '论语' },
  ],
  埋: [
    { pinyin: 'mai2', label: '埋藏 · 掩埋' },
    { pinyin: 'man2', label: '埋怨' },
  ],
  脉: [
    { pinyin: 'mai4', label: '脉搏 · 山脉' },
    { pinyin: 'mo4', label: '脉脉' },
  ],
  闷: [
    { pinyin: 'men4', label: '烦闷 · 闷闷不乐' },
    { pinyin: 'men1', label: '闷热 · 闷声' },
  ],
  蒙: [
    { pinyin: 'meng2', label: '启蒙 · 蒙受' },
    { pinyin: 'meng1', label: '蒙骗 · 瞎蒙' },
    { pinyin: 'meng3', label: '蒙古 · 蒙族' },
  ],
  秘: [
    { pinyin: 'mi4', label: '秘密 · 神秘' },
    { pinyin: 'bi4', label: '秘鲁' },
  ],
  朴: [
    { pinyin: 'pu3', label: '朴素 · 朴实' },
    { pinyin: 'piao2', label: '朴姓' },
    { pinyin: 'po1', label: '朴刀' },
  ],
  铺: [
    { pinyin: 'pu1', label: '铺床 · 铺垫' },
    { pinyin: 'pu4', label: '店铺 · 床铺' },
  ],
  悄: [
    { pinyin: 'qiao1', label: '悄悄 · 静悄悄' },
    { pinyin: 'qiao3', label: '悄然 · 悄声' },
  ],
  切: [
    { pinyin: 'qie1', label: '切开 · 切菜' },
    { pinyin: 'qie4', label: '一切 · 亲切' },
  ],
  亲: [
    { pinyin: 'qin1', label: '亲人 · 亲切' },
    { pinyin: 'qing4', label: '亲家' },
  ],
  任: [
    { pinyin: 'ren4', label: '任务 · 责任' },
    { pinyin: 'ren2', label: '任姓 · 任县' },
  ],
  散: [
    { pinyin: 'san4', label: '散步 · 分散' },
    { pinyin: 'san3', label: '散文 · 散装' },
  ],
  扫: [
    { pinyin: 'sao3', label: '扫地 · 打扫' },
    { pinyin: 'sao4', label: '扫帚' },
  ],
  色: [
    { pinyin: 'se4', label: '颜色 · 脸色' },
    { pinyin: 'shai3', label: '色子 · 掉色' },
  ],
  厦: [
    { pinyin: 'sha4', label: '大厦 · 高楼大厦' },
    { pinyin: 'xia4', label: '厦门' },
  ],
  少: [
    { pinyin: 'shao3', label: '多少 · 少数' },
    { pinyin: 'shao4', label: '少年 · 少爷' },
  ],
  什: [
    { pinyin: 'shen2', label: '什么' },
    { pinyin: 'shi2', label: '什锦 · 什物' },
  ],
  似: [
    { pinyin: 'si4', label: '相似 · 似乎' },
    { pinyin: 'shi4', label: '似的' },
  ],
  弹: [
    { pinyin: 'tan2', label: '弹琴 · 弹性' },
    { pinyin: 'dan4', label: '子弹 · 炸弹' },
  ],
  吐: [
    { pinyin: 'tu3', label: '吐出 · 吐露' },
    { pinyin: 'tu4', label: '呕吐 · 吐血' },
  ],
  鲜: [
    { pinyin: 'xian1', label: '新鲜 · 鲜艳' },
    { pinyin: 'xian3', label: '朝鲜 · 鲜见' },
  ],
  相: [
    { pinyin: 'xiang1', label: '相信 · 互相' },
    { pinyin: 'xiang4', label: '照相 · 相貌' },
  ],
  削: [
    { pinyin: 'xiao1', label: '削皮 · 削铅笔' },
    { pinyin: 'xue1', label: '削弱 · 剥削' },
  ],
  血: [
    { pinyin: 'xue4', label: '血液 · 血压' },
    { pinyin: 'xie3', label: '流血 · 血淋淋' },
  ],
  咽: [
    { pinyin: 'yan1', label: '咽喉' },
    { pinyin: 'yan4', label: '咽下 · 吞咽' },
    { pinyin: 'ye4', label: '哽咽 · 呜咽' },
  ],
  扎: [
    { pinyin: 'zha1', label: '扎针 · 扎实' },
    { pinyin: 'za1', label: '包扎 · 扎辫子' },
    { pinyin: 'zha2', label: '挣扎' },
  ],
  占: [
    { pinyin: 'zhan4', label: '占用 · 占领' },
    { pinyin: 'zhan1', label: '占卜' },
  ],
  涨: [
    { pinyin: 'zhang3', label: '涨价 · 涨潮' },
    { pinyin: 'zhang4', label: '涨红 · 头昏脑涨' },
  ],
  正: [
    { pinyin: 'zheng4', label: '正确 · 正在' },
    { pinyin: 'zheng1', label: '正月' },
  ],
  轴: [
    { pinyin: 'zhou2', label: '车轴 · 轴承' },
    { pinyin: 'zhou4', label: '压轴' },
  ],
  爪: [
    { pinyin: 'zhao3', label: '鹰爪 · 张牙舞爪' },
    { pinyin: 'zhua3', label: '爪子' },
  ],
  钻: [
    { pinyin: 'zuan1', label: '钻研 · 钻孔' },
    { pinyin: 'zuan4', label: '钻石 · 电钻' },
  ],
  答: [
    { pinyin: 'da2', label: '回答 · 答案' },
    { pinyin: 'da1', label: '答应 · 答理' },
  ],
  待: [
    { pinyin: 'dai4', label: '等待 · 对待' },
    { pinyin: 'dai1', label: '待会儿 · 待不住' },
  ],
  担: [
    { pinyin: 'dan1', label: '担心 · 承担' },
    { pinyin: 'dan4', label: '担子 · 重担' },
  ],
  泊: [
    { pinyin: 'bo2', label: '停泊 · 淡泊' },
    { pinyin: 'po1', label: '湖泊 · 血泊' },
  ],
  冲: [
    { pinyin: 'chong1', label: '冲动 · 冲洗' },
    { pinyin: 'chong4', label: '冲劲 · 冲着' },
  ],
  处: [
    { pinyin: 'chu3', label: '处理 · 相处' },
    { pinyin: 'chu4', label: '到处 · 好处' },
  ],
  创: [
    { pinyin: 'chuang1', label: '创伤 · 重创' },
    { pinyin: 'chuang4', label: '创造 · 创新' },
  ],
  挑: [
    { pinyin: 'tiao1', label: '挑选 · 挑水' },
    { pinyin: 'tiao3', label: '挑战 · 挑拨' },
  ],
}
