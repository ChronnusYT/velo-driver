import React from "react";
import { NavigationContainer } from "@react-navigation/native";
import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import { Ionicons } from "@expo/vector-icons";

import Home from "./screens/Home";
import Opcoes from "./screens/Opcoes";
import Atividade from "./screens/Atividade";
import Conta from "./screens/Conta";


const Tab = createBottomTabNavigator();

export default function App() {
  return (
    <NavigationContainer>
      <Tab.Navigator
        screenOptions={({ route }) => ({
          headerShown: false,
          tabBarStyle: {
            backgroundColor: "#0a0a0a", // preto fosco
            borderTopColor: "#0f0", // verde neon como detalhe
          },
          tabBarActiveTintColor: "#0f0", // ícone ativo verde neon
          tabBarInactiveTintColor: "#777", // ícone inativo cinza
          tabBarIcon: ({ color, size }) => {
            let iconName: any;
            if (route.name === "Início") iconName = "home";
            else if (route.name === "Opções") iconName = "apps";
            else if (route.name === "Atividade") iconName = "time";
            else if (route.name === "Conta") iconName = "person";
            return <Ionicons name={iconName} size={size} color={color} />;
          },
        })}
      >
        <Tab.Screen name="Início" component={Home} />
        <Tab.Screen name="Opções" component={Opcoes} />
        <Tab.Screen name="Atividade" component={Atividade} />
        <Tab.Screen name="Conta" component={Conta} />
      </Tab.Navigator>
    </NavigationContainer>
  );
}
