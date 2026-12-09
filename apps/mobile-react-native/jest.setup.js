

jest.mock('@react-navigation/native', () => {
  const React = require('react');
  return {
    DarkTheme: {dark: true, colors: {}, fonts: {}},
    DefaultTheme: {dark: false, colors: {}, fonts: {}},
    NavigationContainer: ({children}) => React.createElement(React.Fragment, null, children),
  };
});

jest.mock('@react-navigation/native-stack', () => {
  const React = require('react');
  const Screen = () => null;
  return {
    createNativeStackNavigator: () => ({
      Navigator: ({children, initialRouteName}) => {
        const screens = React.Children.toArray(children);
        const selected = screens.find(screen => screen.props.name === initialRouteName) || screens[0];
        return selected
          ? React.createElement(selected.props.component, {
              navigation: {navigate: jest.fn(), reset: jest.fn(), goBack: jest.fn(), addListener: () => () => {}},
              route: {params: {}},
            })
          : null;
      },
      Screen,
    }),
  };
});

jest.mock('react-native-safe-area-context', () => {
  const React = require('react');
  const {View} = require('react-native');
  return {
    SafeAreaProvider: ({children}) => React.createElement(View, null, children),
    SafeAreaView: ({children, style}) => React.createElement(View, {style}, children),
    useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0}),
  };
});

jest.mock('@react-native-async-storage/async-storage', () => {
  const values = new Map();
  return {
    createAsyncStorage: () => ({
      getItem: jest.fn(async key => values.has(key) ? values.get(key) : key === 'model_deleted_by_user' ? 'true' : null),
      setItem: jest.fn(async (key, value) => { values.set(key, value); }),
      setMany: jest.fn(async entries => { Object.entries(entries).forEach(([key, value]) => values.set(key, value)); }),
      removeItem: jest.fn(async key => { values.delete(key); }),
    }),
  };
});

jest.mock('react-native-image-picker', () => ({
  launchImageLibrary: jest.fn(async () => ({didCancel: true})),
}));

jest.mock('@react-native-documents/picker', () => ({
  pickDirectory: jest.fn(async () => ({uri: 'file:///test'})),
  keepLocalCopy: jest.fn(async () => [{status: 'success', localUri: 'file:///cache/test'}]),
}));

jest.mock('react-native-fs', () => ({
  __esModule: true,
  default: {
    DocumentDirectoryPath: '/documents',
    CachesDirectoryPath: '/cache',
    exists: jest.fn(async () => false),
    stat: jest.fn(async () => ({size: 0})),
    readFile: jest.fn(async () => ''),
    readDir: jest.fn(async () => []),
    writeFile: jest.fn(async () => undefined),
    moveFile: jest.fn(async () => undefined),
    copyFile: jest.fn(async () => undefined),
    unlink: jest.fn(async () => undefined),
    mkdir: jest.fn(async () => undefined),
    downloadFile: jest.fn(() => ({jobId: 1, promise: Promise.resolve({statusCode: 200, bytesWritten: 0, jobId: 1})})),
    stopDownload: jest.fn(),
    hash: jest.fn(async () => '0'.repeat(64)),
  },
}));

jest.mock('react-native-vector-icons/MaterialIcons', () => 'MaterialIcons');

jest.mock('onnxruntime-react-native', () => ({
  InferenceSession: {create: jest.fn(async () => ({run: jest.fn(async () => ({logits: {data: new Float32Array([0, 0])}})), release: jest.fn(async () => undefined)}))},
  Tensor: class Tensor { constructor(type, data, dims) { this.type = type; this.data = data; this.dims = dims; } dispose() {} },
}));

jest.mock('react-native-image-resizer', () => ({
  __esModule: true,
  default: {createResizedImage: jest.fn(async () => ({path: '/cache/resized.jpg', uri: 'file:///cache/resized.jpg', size: 0, name: 'resized.jpg', width: 224, height: 224}))},
}));

