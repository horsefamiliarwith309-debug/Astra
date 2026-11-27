import type { ThemeConfig } from 'antd'

export const theme: ThemeConfig = {
  token: {
    colorPrimary: '#c76442',
    colorInfo: '#c76442',
    colorText: '#242725',
    colorTextSecondary: '#707670',
    colorBorder: '#dfe3de',
    colorBgContainer: '#ffffff',
    borderRadius: 8,
    fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", sans-serif',
    controlHeight: 32,
  },
  components: {
    Button: {
      controlHeight: 32,
      controlHeightSM: 24,
      primaryShadow: 'none',
      defaultShadow: 'none',
      dangerShadow: 'none',
    },
    Select: {
      controlHeight: 32,
    },
    Input: {
      controlHeight: 32,
    },
  },
}
