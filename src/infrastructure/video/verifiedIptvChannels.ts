// Tracks sampled anonymously from public HLS streams.
// Match the upstream channel id and exact HTTPS stream URL so a replacement is never assumed to be HD.
export const IPTV_UNIFIED_CATALOG_URL = 'https://iptv-org.github.io/iptv/countries/cn.m3u';
export const IPTV_UNIFIED_SECTIONS: ReadonlyArray<readonly [url: string, label: string]> = [
  [IPTV_UNIFIED_CATALOG_URL, '中国电视'],
  ['https://iptv-org.github.io/iptv/languages/zho.m3u', '中文公共'],
  ['https://iptv-org.github.io/iptv/countries/tw.m3u', '台湾电视'],
];

type VerifiedIptvChannel = readonly [
  tvgId: string,
  streamUrl: string,
  width: number,
  height: number,
  codec: 'h264' | 'hevc',
  displayName?: string,
];

const VERIFIED_IPTV_CHANNELS: Readonly<Partial<Record<string, readonly VerifiedIptvChannel[]>>> = {
  "https://iptv-org.github.io/iptv/languages/zho.m3u": [
    ["CGTNGlobalBiz.cn@SD", "https://fastlive.cctvplus.com/out/v1/2b3d8a0c805d437f9dc85b764c2ac599/index.m3u8", 1920, 1080, "h264", "CGTN 环球财经"],
    ["DiscoveringChina.cn@SD", "https://fastlive.cctvplus.com/out/v1/8442c3bfd4c64a3984389328f6087879/index.m3u8", 1920, 1080, "h264", "发现中国"],
    ["CloseUpChina.cn@SD", "https://fastlive.cctvplus.com/out/v1/8b4721e0e55f41c0b6dc1f62a79f4a2d/index.m3u8", 1920, 1080, "h264", "近观中国"],
    ["ChinaTravel.cn@SD", "https://fastlive.cctvplus.com/out/v1/ca6f9297b7314a63959435028af287fc/index.m3u8", 1920, 1080, "h264", "中国文旅"],
  ],
  "https://iptv-org.github.io/iptv/countries/cn.m3u": [
    ["AnhuiTV.cn@SD", "https://restream.pdtvhd.com/memfs/c1cd2ed0-3b2b-4c25-af98-a7fb0b1eb130.m3u8", 1920, 1080, "h264", "安徽卫视"],
    ["LanzhouComprehensiveNewsChannel.cn@SD", "https://liveplus.lzr.com.cn/xwzh/HD/live.m3u8", 1920, 1080, "h264", "兰州新闻综合"],
    ["ZhejiangInternationalChannel.cn@SD", "https://ali-m-l.cztv.com/channels/lantian/channel10/1080p.m3u8", 1920, 1080, "h264", "浙江国际"],
    ["HunanEconomyChannel.cn@SD", "https://p8.vzan.com/slowlive/415983998730568937/live.m3u8", 1920, 1080, "h264", "湖南经视"],
    ["YichangSanxiaGeneralChannel.cn@SD", "https://liveplay.ycrmt.cn/sxgd/zhpd.m3u8", 1920, 1080, "h264", "宜昌三峡综合"],
    ["LanzhouCultureTourismChannel.cn@SD", "https://liveplus.lzr.com.cn/wlpd/HD/live.m3u8", 1920, 1080, "h264", "兰州文化旅游"],
    ["YichangSanxiaTravelLifeChannel.cn@SD", "https://liveplay.ycrmt.cn/sxgd/lysh.m3u8", 1920, 1080, "h264", "宜昌三峡旅游生活"],
    ["XizangTVChinese.cn@SD", "https://pili-live-hls-zdzz-tv.zzxwcm.cn/zdzz-tv/nqzh.m3u8", 1920, 1080, "h264", "西藏卫视汉语频道"],
    ["XizangTVTibetan.cn@SD", "https://live.vtibet.cn/live/ZYWS20261016.stream.m3u8", 1920, 1080, "h264", "西藏卫视藏语频道"],
  ],
  "https://iptv-org.github.io/iptv/countries/tw.m3u": [
    ["BeautifulLifeTV.tw@SD", "https://5ddce30eb4b55.streamlock.net/bltvhd/bltv1/playlist.m3u8", 1280, 720, "h264"],
    ["SupremeMasterTV.tw@SD", "https://lbs-us1.suprememastertv.com/720p.m3u8", 1280, 720, "h264"],
  ],
};

export function getVerifiedIptvChannels(sourceUrl: URL): readonly VerifiedIptvChannel[] | undefined {
  return VERIFIED_IPTV_CHANNELS[`${sourceUrl.origin}${sourceUrl.pathname}`];
}
