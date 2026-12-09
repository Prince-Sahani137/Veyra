cmake_minimum_required(VERSION 3.22.1)
project(veyra_discord LANGUAGES CXX)

add_library(veyra_discord SHARED discord_bridge.cpp)
target_compile_features(veyra_discord PRIVATE cxx_std_17)

find_package(discord_partner_sdk REQUIRED CONFIG)
find_library(android_log_lib log REQUIRED)

target_link_libraries(
    veyra_discord
    PRIVATE
    discord_partner_sdk::discord_partner_sdk
    ${android_log_lib}
)
