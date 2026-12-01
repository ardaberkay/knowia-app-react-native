import { useState, useMemo, useCallback, useRef } from 'react';
import { StyleSheet, View, TouchableOpacity, Alert, ImageBackground, useWindowDimensions, Platform } from 'react-native';
import { Text, TextInput } from '../../components/ui/AppText';
import FormScrollView from '../../components/layout/FormScrollView';
import * as WebBrowser from 'expo-web-browser';
import { useAuth } from '../../contexts/AuthContext';
import { useTheme } from '../../theme/theme';
import { typography, fonts } from '../../theme/typography';
import { useTranslation } from 'react-i18next';
import PhosphorIcon from '../../components/ui/PhosphorIcon';
import { ICONS } from '../../theme/icons';

const REGISTER_LINKS = {
  privacy: 'https://www.knowia.online/policy',
  terms: 'https://www.knowia.online/terms',
};

export default function RegisterScreen({ navigation }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const passwordInputRef = useRef(null);
  const confirmInputRef = useRef(null);
  const { register } = useAuth();
  const { colors } = useTheme();
  const { t } = useTranslation();
  
  // useWindowDimensions hook'u - ekran döndürme desteği
  const { height } = useWindowDimensions();
  
  const containerPaddingTop = useMemo(() => {
    return height * 0.27;
  }, [height]);

  const openLink = useCallback(async (url) => {
    try {
      await WebBrowser.openBrowserAsync(url, {
        toolbarColor: colors.buttonColor,
        enableBarCollapsing: true,
      });
    } catch {
      Alert.alert(t('register.error', 'Hata'), t('register.linkError', 'Link açılamadı'));
    }
  }, [colors.buttonColor, t]);

  const handleRegister = async () => {
    if (loading) return;
    if (password !== confirmPassword) {
      Alert.alert(t('register.error', 'Hata'), t('register.passwordMatchError', 'Şifreler eşleşmiyor'));
      return;
    }

    try {
      setLoading(true);
      const { error } = await register(email, password);
      if (error) throw error;
      
      Alert.alert(
        t('register.success', 'Başarılı'),
        t('register.successMessage', 'Kayıt işlemi tamamlandı. Lütfen e-posta adresinizi doğrulayın.'),
        [{ text: t('register.ok', 'Tamam'), onPress: () => navigation.navigate('Login') }]
      );
    } catch (error) {
      console.error('Register error:', error?.message || error);
      // "already registered" is worth saying; other server texts are technical
      const exists = /already registered|already exists/i.test(error?.message || '');
      Alert.alert(
        t('register.error', 'Hata'),
        exists
          ? t('register.emailExists', 'Bu e-posta ile zaten bir hesap var.')
          : t('register.errorMessageRegister', 'Kayıt yapılırken bir hata oluştu'),
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <ImageBackground
      source={require('../../assets/images/bgtwo.png')}
      style={styles.backgroundImage}
      resizeMode="cover"
    >
      <FormScrollView
        style={styles.scrollView}
        contentContainerStyle={[styles.container, { paddingTop: containerPaddingTop }]}
        keyboardShouldPersistTaps="handled"
        // a drag on the form closes the keyboard
        keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
        showsVerticalScrollIndicator={false}
        extraScrollHeight={50}
      >
        <View style={styles.form}>
          <View style={styles.inputContainer}>
            <View style={{justifyContent: 'center', alignItems: 'center', width: 25, height: 22}}>
              <PhosphorIcon icon={ICONS.email} size={22} color={colors.muted} />
            </View>
            <TextInput
              style={[styles.input, typography.styles.body, { color: '#1C1C1C' }]}
              placeholder={t('register.emailPlaceholder', 'Email')}
              placeholderTextColor={colors.muted}
              value={email}
              onChangeText={setEmail}
              autoCapitalize="none"
              keyboardType="email-address"
              returnKeyType="next"
              submitBehavior="submit"
              onSubmitEditing={() => passwordInputRef.current?.focus()}
            />
          </View>
          <View style={styles.inputContainer}>
            <View style={{justifyContent: 'center', alignItems: 'center', width: 25, height: 22}}>
              <PhosphorIcon icon={ICONS.password} size={22} color={colors.muted} />
            </View>
            <TextInput
              ref={passwordInputRef}
              style={[styles.input, typography.styles.body, { color: '#1C1C1C' }]}
              placeholder={t('register.passwordPlaceholder', 'Şifre')}
              placeholderTextColor={colors.muted}
              value={password}
              onChangeText={setPassword}
              secureTextEntry={!showPassword}
              returnKeyType="next"
              submitBehavior="submit"
              onSubmitEditing={() => confirmInputRef.current?.focus()}
            />
            <TouchableOpacity
              onPress={() => setShowPassword(prev => !prev)}
              style={{justifyContent: 'center', alignItems: 'center', width: 28, height: 22}}
              disabled={loading}
            >
              <PhosphorIcon icon={showPassword ? ICONS.visible : ICONS.hidden} size={22} color={colors.muted} />
            </TouchableOpacity>
          </View>
          <View style={styles.inputContainer}>
            <View style={{justifyContent: 'center', alignItems: 'center', width: 25, height: 22}}>
              <PhosphorIcon icon={ICONS.password} size={22} color={colors.muted} />
            </View>
            <TextInput
              ref={confirmInputRef}
              style={[styles.input, typography.styles.body]}
              placeholder={t('register.confirmPasswordPlaceholder', 'Şifre Tekrar')}
              placeholderTextColor={colors.muted}
              value={confirmPassword}
              onChangeText={setConfirmPassword}
              secureTextEntry={!showConfirmPassword}
              returnKeyType="go"
              onSubmitEditing={handleRegister}
            />
            <TouchableOpacity
              onPress={() => setShowConfirmPassword(prev => !prev)}
              style={{justifyContent: 'center', alignItems: 'center', width: 28, height: 22}}
              disabled={loading}
            >
              <PhosphorIcon icon={showConfirmPassword ? ICONS.visible : ICONS.hidden} size={22} color={colors.muted} />
            </TouchableOpacity>
          </View>
          <View style={styles.policyLinksRow}>
            <TouchableOpacity onPress={() => openLink(REGISTER_LINKS.privacy)} activeOpacity={0.7}>
              <Text style={[typography.styles.subhead, styles.policyLink, { color: '#FFFFFF' }]}>
                {t('profile.privacy', 'Gizlilik Politikası')}
              </Text>
            </TouchableOpacity>
            <Text style={[typography.styles.subhead, styles.policyText, { color: colors.text }]}>
              {t('register.and', ' ve ')}
            </Text>
            <TouchableOpacity onPress={() => openLink(REGISTER_LINKS.terms)} activeOpacity={0.7}>
              <Text style={[typography.styles.subhead, styles.policyLink, { color: '#FFFFFF' }]}>
                {t('profile.terms', 'Kullanım Koşulları')}
              </Text>
            </TouchableOpacity>
          </View>
          <Text style={[typography.styles.subhead, styles.policyAgreeText, { color: colors.text }]}>
            {t('register.agreeByRegistering', 'Kayıt olarak kabul etmiş olursunuz.')}
          </Text>
          <TouchableOpacity 
            style={[styles.button, loading && styles.buttonDisabled]}
            onPress={handleRegister}
            disabled={loading}
          >
            <Text style={[styles.buttonText, typography.styles.headline, { color: '#FFFFFF' }]}>
              {loading ? t('register.registering', 'Kayıt yapılıyor...') : t('register.register', 'Kayıt Ol')}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity 
            style={[styles.linkButton, { backgroundColor: 'rgba(255, 255, 255, 0.15)', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8 }]}
            onPress={() => navigation.navigate('Login')}
          >
            <Text style={[styles.linkText, typography.styles.body, { color: '#FFFFFF' }]}>
              {t('register.didUAcc', 'Zaten hesabınız var mı?')} {' '}
              <Text style={typography.styles.headline}>{t('register.login', 'Giriş yapın')}</Text>
            </Text>
          </TouchableOpacity>
        </View>
      </FormScrollView>
    </ImageBackground>
  );
}

const styles = StyleSheet.create({
  scrollView: {
    flex: 1,
  },
  container: {
    flexGrow: 1,
    padding: 20,
    justifyContent: 'center',
    // paddingTop dinamik olarak uygulanacak
  },
  form: {
    gap: 15,
  },
  policyLinksRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 0,
    paddingHorizontal: 8,
  },
  policyText: {
    marginRight: 0,
  },
  policyLink: {
    textDecorationLine: 'underline',
  },
  policyAgreeText: {
    textAlign: 'center',
    paddingHorizontal: 12,
    marginTop: -6,
  },
  input: {
    flex: 1,
    paddingVertical: 12,
  },
  inputContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.5)',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: 'rgba(255, 255, 255, 0.95)',
    gap: 8,
  },
  button: {
    padding: 15,
    borderRadius: 10,
    alignItems: 'center',
    // frosted glass on the orange background: translucent white, thin white edge
    backgroundColor: 'rgba(255, 255, 255, 0.24)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.6)',
  },
  buttonDisabled: {
    opacity: 0.7,
  },
  buttonText: {
    fontFamily: fonts.bold,
  },
  linkButton: {

    alignItems: 'center',
  },
  linkText: {
    // fontSize ve fontFamily artık typography'den geliyor
  },
  backgroundImage: {
    flex: 1,
    width: '100%',
    height: '100%',
  },
}); 